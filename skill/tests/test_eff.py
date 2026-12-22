"""剪辑记录路提速（eff-skill）的验收：只更快、更省内存，出来的帧逐值不变。

- 颗粒噪声场过完一镜就放，再要重算出逐值相同的帧。
- 复用的单镜产物不再单独整段读回校验，并进拼接那次读取；产物坏了照样核出来，作废这次输出、
  重建这一镜、从头再拼，出来的片和哈希与好的时候逐帧相同。
- 底片缓存（edit/print/）：没动的镜头直接用上一回过完底片的帧；命中、不命中、缓存坏了，
  交给编码器的帧都和不用缓存（--no-print-cache）逐帧相同。
- 单镜合成几镜并行、合成哈希边写边算：产物、哈希和串行写完再读回算的逐值相同。
- 拼接时几个线程一起过底片（几帧一块）：交给编码器的帧和单线程逐值相同。
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))


def _load_print():
    spec = importlib.util.spec_from_file_location("ctv_print_eff", SCRIPTS / "print.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ctv_print = _load_print()


def _load_test_stage():
    spec = importlib.util.spec_from_file_location("test_stage_eff", Path(__file__).resolve().parent / "test_stage.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ts = _load_test_stage()
import stage  # noqa: E402
from _media import decode  # noqa: E402


def _assemble(project: Path, out: Path, hashes: Path, *extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / "assemble.py"), str(project), "-o", str(out),
         "--hashes-out", str(hashes), *extra],
        capture_output=True, text=True, cwd=str(SCRIPTS),
    )


def _frames(path: Path) -> list:
    return [f.copy() for f in decode(path, pix="rgb24")]


def _stage_dirs(project: Path) -> dict:
    """镜头 id → 单镜产物目录（按 hashes 里的合成哈希对 stage.json）。"""
    out = {}
    for d in (project / "edit" / "stage").iterdir():
        if d.is_dir() and (d / "stage.json").is_file():
            out[json.loads((d / "stage.json").read_text(encoding="utf-8"))["sha256"]] = d
    return out


def _img(seed: int, h: int = 36, w: int = 64) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.random((h, w, 3), dtype=np.float32)


class GrainReleaseTest(unittest.TestCase):
    def _look(self):
        return ctv_print.Look(grade=True, soften=0.4, grain=0.035, grain_seed=7)

    def test_only_current_shot_grain_is_kept(self):
        look = self._look()
        for sid in ("a1", "a2", "a3"):
            for j in range(6):
                look.apply(_img(j), j, sid)
            self.assertEqual(list(look._shot_grains), [sid])
            self.assertLessEqual(len(look._shot_grains[sid]._cache), 4)
        look.release()
        self.assertEqual(look._shot_grains, {})

    def test_frames_identical_after_release_and_interleaving(self):
        ref_look = self._look()
        ref = {sid: [ctv_print.to8(ref_look.apply(_img(10 + j), j, sid)) for j in range(5)]
               for sid in ("a1", "a2")}
        look = self._look()
        # 先过 a2、放掉，再过 a1、a2 交错取：噪声场重算，帧逐值相同
        for j in range(5):
            look.apply(_img(10 + j), j, "a2")
        look.release()
        for j in range(5):
            got1 = ctv_print.to8(look.apply(_img(10 + j), j, "a1"))
            got2 = ctv_print.to8(look.apply(_img(10 + j), j, "a2"))
            self.assertTrue(np.array_equal(got1, ref["a1"][j]), f"a1 第 {j} 帧")
            self.assertTrue(np.array_equal(got2, ref["a2"][j]), f"a2 第 {j} 帧")



class DeferredStageCheckTest(unittest.TestCase):
    """复用产物的内容校验并进拼接读回：好的照用，坏的核出来重建，片逐帧不变。"""

    def _first(self, td):
        project = Path(td)
        ts.build_fixture(project)
        rec = ts.record.load(project)
        rec["look"]["print"].update({"grade": True, "soften": 0.4, "grain": 0.035, "grain_seed": 7})
        rec["look"]["lens"] = {"vignette": 0.1, "ca": 0.4}
        ts.record.save(rec, project)
        out1 = project / "out" / "a.mov"
        h1 = project / "out" / "h1.json"
        r1 = _assemble(project, out1, h1, "--no-print-cache")
        self.assertEqual(r1.returncode, 0, r1.stdout + r1.stderr)
        return project, out1, json.loads(h1.read_text(encoding="utf-8"))

    def _again(self, project, name):
        # 不用底片缓存：这一组要的就是从单镜产物读回、过底片那条路
        out = project / "out" / f"{name}.mov"
        h = project / "out" / f"{name}.json"
        r = _assemble(project, out, h, "--no-print-cache")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return r, out, json.loads(h.read_text(encoding="utf-8"))

    def test_reuse_reads_each_stage_once_and_film_identical(self):
        with tempfile.TemporaryDirectory() as td:
            project, out1, hashes1 = self._first(td)
            r2, out2, hashes2 = self._again(project, "b")
            self.assertIn("单镜合成：新合 0 镜，复用 6 镜", r2.stdout)
            self.assertNotIn("校验不过", r2.stdout)
            self.assertEqual(hashes2, hashes1)
            f1, f2 = _frames(out1), _frames(out2)
            self.assertEqual(len(f1), len(f2))
            for i, (x, y) in enumerate(zip(f1, f2)):
                self.assertTrue(np.array_equal(x, y), f"第 {i} 帧")

    def _corrupt_and_check(self, corrupt):
        with tempfile.TemporaryDirectory() as td:
            project, out1, hashes1 = self._first(td)
            dirs = _stage_dirs(project)
            bad = dirs[hashes1["s1"]["sha256"]]
            corrupt(bad, dirs[hashes1["s2"]["sha256"]])
            r2, out2, hashes2 = self._again(project, "b")
            self.assertIn("读回校验不过", r2.stdout)
            self.assertIn("单镜合成：新合 1 镜，复用 5 镜", r2.stdout)
            self.assertEqual(hashes2, hashes1)
            f1, f2 = _frames(out1), _frames(out2)
            self.assertEqual(len(f1), len(f2))
            for i, (x, y) in enumerate(zip(f1, f2)):
                self.assertTrue(np.array_equal(x, y), f"第 {i} 帧")
            # 重建过的产物再合一遍：全复用、不再报坏
            r3, _, hashes3 = self._again(project, "c")
            self.assertIn("单镜合成：新合 0 镜，复用 6 镜", r3.stdout)
            self.assertNotIn("校验不过", r3.stdout)
            self.assertEqual(hashes3, hashes1)

    def test_swapped_content_is_caught_rebuilt_and_film_identical(self):
        # s1 和 s2 都是 12 帧：把 s2 的产物文件抄进 s1 的目录（能解码、帧数对，内容不对）
        self._corrupt_and_check(lambda bad, other: shutil.copyfile(other / stage.FFV1_FILE, bad / stage.FFV1_FILE))

    def test_truncated_file_is_caught_rebuilt_and_film_identical(self):
        def cut(bad, _other):
            f = bad / stage.FFV1_FILE
            data = f.read_bytes()
            f.write_bytes(data[: len(data) // 2])
        self._corrupt_and_check(cut)



class PrintCacheTest(unittest.TestCase):
    def _project(self, td):
        project = Path(td)
        ts.build_fixture(project)
        rec = ts.record.load(project)
        rec["look"]["print"].update({"grade": True, "soften": 0.4, "grain": 0.035, "grain_seed": 7})
        rec["look"]["lens"] = {"vignette": 0.1, "ca": 0.4}
        ts.record.save(rec, project)
        return project

    def _run(self, project, name, *extra):
        out = project / "out" / f"{name}.mov"
        h = project / "out" / f"{name}.json"
        r = _assemble(project, out, h, *extra)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return r, out, json.loads(h.read_text(encoding="utf-8"))

    def _same_film(self, a, b):
        fa, fb = _frames(a), _frames(b)
        self.assertEqual(len(fa), len(fb))
        for i, (x, y) in enumerate(zip(fa, fb)):
            self.assertTrue(np.array_equal(x, y), f"第 {i} 帧")

    @staticmethod
    def _cache_entries(project):
        root = project / "edit" / "print"
        return sorted(d.name for d in root.iterdir() if d.is_dir() and not d.name.startswith(".")) if root.is_dir() else []

    @staticmethod
    def _hits(r):
        return [ln for ln in r.stdout.splitlines() if ln.rstrip().endswith("底片缓存")]

    def test_hit_film_identical_to_no_cache(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._project(td)
            r1, out1, h1 = self._run(project, "a")
            self.assertEqual(self._hits(r1), [])
            self.assertEqual(len(self._cache_entries(project)), 6)
            r2, out2, h2 = self._run(project, "b")
            self.assertEqual(len(self._hits(r2)), 6)
            r3, out3, h3 = self._run(project, "c", "--no-print-cache")
            self.assertEqual(self._hits(r3), [])
            self.assertEqual(h2, h1)
            self.assertEqual(h3, h1)
            self._same_film(out2, out1)
            self._same_film(out2, out3)

    def test_change_one_shot_only_it_is_reprinted(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._project(td)
            _, _, h1 = self._run(project, "a")
            before = set(self._cache_entries(project))
            rec = ts.record.load(project)
            for item in rec["sequence"]:
                if item["shot"] == "s2":
                    item["len"] = 10
            ts.record.save(rec, project)
            r2, out2, h2 = self._run(project, "b")
            hits = self._hits(r2)
            self.assertEqual(len(hits), 5)
            self.assertFalse(any(ln.strip().startswith("s2 ") for ln in hits))
            for sid in ("s1", "s3", "s4", "s5", "s6"):
                self.assertEqual(h2[sid], h1[sid], sid)
            self.assertNotEqual(h2["s2"]["final"], h1["s2"]["final"])
            after = set(self._cache_entries(project))
            self.assertEqual(len(after), 6)            # 旧的 s2 缓存清掉，新的留下
            self.assertEqual(len(after - before), 1)
            _, out3, h3 = self._run(project, "c", "--no-print-cache")
            self.assertEqual(h3, h2)
            self._same_film(out2, out3)

    def test_look_change_misses_and_matches_no_cache(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._project(td)
            _, _, h1 = self._run(project, "a")
            rec = ts.record.load(project)
            rec["look"]["print"]["grain_seed"] = 8
            ts.record.save(rec, project)
            r2, out2, h2 = self._run(project, "b")
            self.assertEqual(self._hits(r2), [])
            for sid in h1:
                self.assertEqual(h2[sid]["sha256"], h1[sid]["sha256"])
                self.assertNotEqual(h2[sid]["final"], h1[sid]["final"])
            _, out3, h3 = self._run(project, "c", "--no-print-cache")
            self.assertEqual(h3, h2)
            self._same_film(out2, out3)

    def test_corrupt_cache_is_caught_and_film_identical(self):
        with tempfile.TemporaryDirectory() as td:
            project = self._project(td)
            _, out1, h1 = self._run(project, "a")
            root = project / "edit" / "print"
            by_shot = {json.loads((root / n / "print.json").read_text(encoding="utf-8"))["shot"]: root / n
                       for n in self._cache_entries(project)}
            # s1、s2 都是 12 帧：把 s2 的缓存帧抄进 s1 的（能解码、帧数对，内容不对）
            shutil.copyfile(by_shot["s2"] / "frames.mkv", by_shot["s1"] / "frames.mkv")
            r2, out2, h2 = self._run(project, "b")
            self.assertIn("底片缓存读回校验不过", r2.stdout)
            self.assertEqual(h2, h1)
            self._same_film(out2, out1)
            r3, out3, h3 = self._run(project, "c")
            self.assertNotIn("校验不过", r3.stdout)
            self.assertEqual(len(self._hits(r3)), 6)
            self.assertEqual(h3, h1)
            self._same_film(out3, out1)



class ParallelInlineStageTest(unittest.TestCase):
    def _stage_metas(self, project):
        out = {}
        for d in (project / "edit" / "stage").iterdir():
            if d.is_dir() and not d.name.startswith("."):
                meta = json.loads((d / "stage.json").read_text(encoding="utf-8"))
                out[d.name] = (meta["sha256"], meta["frame_hashes"], meta["frames"])
        return out

    def test_parallel_inline_equals_serial_readback(self):
        with tempfile.TemporaryDirectory() as td:
            a, b = Path(td) / "a", Path(td) / "b"
            ts.build_fixture(a)
            ts.build_fixture(b)
            # a：stage.py 命令行，串行、写完整段读回算哈希（原来的路）
            env = dict(os.environ, CTV_STAGE_JOBS="1")
            r = subprocess.run([sys.executable, str(SCRIPTS / "stage.py"), str(a)],
                               capture_output=True, text=True, cwd=str(SCRIPTS), env=env)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            # b：assemble，4 镜并行、边写边算
            env = dict(os.environ, CTV_STAGE_JOBS="4")
            r = subprocess.run([sys.executable, str(SCRIPTS / "assemble.py"), str(b), "-o", str(b / "out" / "f.mov"),
                                "--hashes-out", str(b / "out" / "h.json")],
                               capture_output=True, text=True, cwd=str(SCRIPTS), env=env)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("单镜合成：新合 6 镜，复用 0 镜", r.stdout)
            self.assertNotIn("校验不过", r.stdout)
            ma, mb = self._stage_metas(a), self._stage_metas(b)
            self.assertEqual(set(ma), set(mb))
            self.assertEqual(ma, mb)
            # 盘上产物读回重算也一样
            for fp, (sha, fh, n) in mb.items():
                got = stage.hash_stage_file(b / "edit" / "stage" / fp / stage.FFV1_FILE, ts.W, ts.H, n)
                self.assertEqual(got, (sha, fh))



class ParallelPrintTest(unittest.TestCase):
    def test_jobs_only_when_many_frames_need_printing(self):
        spec = importlib.util.spec_from_file_location("assemble_eff", SCRIPTS / "assemble.py")
        asm = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(asm)
        old = os.environ.pop("CTV_PRINT_JOBS", None)
        try:
            self.assertEqual(asm._print_jobs(50), 1)
            self.assertEqual(asm._print_jobs(asm.PRINT_PAR_MIN - 1), 1)
            self.assertEqual(asm._print_jobs(5000), max(1, min(4, (os.cpu_count() or 4) // 4)))
            os.environ["CTV_PRINT_JOBS"] = "3"
            self.assertEqual(asm._print_jobs(50), 3)
        finally:
            os.environ.pop("CTV_PRINT_JOBS", None)
            if old is not None:
                os.environ["CTV_PRINT_JOBS"] = old

    def test_fork_blocks_equal_sequential(self):
        look = ctv_print.Look(grade=True, soften=0.4, grain=0.035, grain_seed=7)
        imgs = [_img(100 + j) for j in range(11)]
        seq = [ctv_print.to8(look.apply(im, j, "s9")) for j, im in enumerate(imgs)]
        look.release()
        got = []
        for j0 in (8, 4, 0):   # 倒着做、每块一份 fork
            lk = look.fork()
            got = [ctv_print.to8(lk.apply(im, j0 + i, "s9")) for i, im in enumerate(imgs[j0:j0 + 4])] + got
        self.assertEqual(len(got), len(seq))
        for j, (x, y) in enumerate(zip(seq, got)):
            self.assertTrue(np.array_equal(x, y), f"第 {j} 帧")

    def test_parallel_print_film_identical_to_single_thread(self):
        with tempfile.TemporaryDirectory() as td:
            project = Path(td)
            ts.build_fixture(project)
            rec = ts.record.load(project)
            rec["look"]["print"].update({"grade": True, "soften": 0.4, "grain": 0.035, "grain_seed": 7})
            rec["look"]["lens"] = {"vignette": 0.1, "ca": 0.4}
            ts.record.save(rec, project)
            outs = {}
            for jobs in ("1", "4"):
                out = project / "out" / f"j{jobs}.mov"
                h = project / "out" / f"j{jobs}.json"
                r = subprocess.run([sys.executable, str(SCRIPTS / "assemble.py"), str(project), "-o", str(out),
                                    "--hashes-out", str(h), "--no-print-cache"],
                                   capture_output=True, text=True, cwd=str(SCRIPTS),
                                   env=dict(os.environ, CTV_PRINT_JOBS=jobs))
                self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
                outs[jobs] = (out, json.loads(h.read_text(encoding="utf-8")))
            self.assertEqual(outs["1"][1], outs["4"][1])
            f1, f4 = _frames(outs["1"][0]), _frames(outs["4"][0])
            self.assertEqual(len(f1), len(f4))
            for i, (x, y) in enumerate(zip(f1, f4)):
                self.assertTrue(np.array_equal(x, y), f"第 {i} 帧")


class OutputSafetyTest(unittest.TestCase):
    def test_failed_retries_preserve_previous_movie_and_sidecars(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            ts.build_fixture(p)
            out = p / 'out' / 'film.mp4'
            h, timing = out.with_suffix('.json'), out.parent / 'timing.json'
            args = (p, out, h, '--timing-out', str(timing))
            first = _assemble(*args)
            self.assertEqual(first.returncode, 0, first.stderr)
            # 经临时文件发布的片和旁路文件，权限照常跟 umask 走（mkstemp 默认 0600，别的账号和服务会读不到片）。
            umask = os.umask(0)
            os.umask(umask)
            for f in out.parent.iterdir():
                self.assertEqual(f.stat().st_mode & 0o777, 0o666 & ~umask, f.name)
            before = {f: f.read_bytes() for f in out.parent.iterdir()}
            for f in (p / 'edit' / 'print').glob('*/print.json'):
                meta = json.loads(f.read_text())
                if meta['shot'] in ('s2', 's4', 's6'):
                    meta['final'] = '0' * 64
                    f.write_text(json.dumps(meta))
            r = _assemble(*args)
            self.assertNotEqual(r.returncode, 0)
            self.assertEqual(r.stdout.count('读回校验不过'), 3)
            self.assertEqual(set(out.parent.iterdir()), set(before))
            for f, data in before.items():
                self.assertTrue(f.read_bytes() == data, f.name)

    def test_worker_interrupt_and_late_sidecar_failure_leave_no_output(self):
        from unittest.mock import patch
        import assemble as asm
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            ts.build_fixture(p)
            out = p / 'out' / 'film.mp4'
            args = [str(p), '-o', str(out), '--no-print-cache']
            real = asm._print_block

            def interrupt(look, lens, sid, j, frames):
                if sid == 's4':
                    raise KeyboardInterrupt
                return real(look, lens, sid, j, frames)

            with patch.dict(os.environ, CTV_PRINT_JOBS='4'), patch.object(asm, '_print_block', interrupt), \
                    patch('builtins.print'), self.assertRaises(KeyboardInterrupt):
                asm.main(args)
            self.assertFalse(list(out.parent.iterdir()))
            blocker = out.parent / 'not-a-directory'
            blocker.write_bytes(b'x')
            with patch('builtins.print'), self.assertRaises(OSError):
                asm.main(args + ['--timing-out', str(blocker / 'time.json')])
            self.assertEqual(list(out.parent.iterdir()), [blocker])


class DecoderPipeTest(unittest.TestCase):
    def test_ffv1_drains_large_stderr_before_stdout(self):
        from unittest.mock import patch
        # 子进程先把错误管道写满再送帧；alarm 保证回归时也不会挂住测试。
        child = ('import signal,sys; signal.alarm(3); '
                 'sys.stderr.buffer.write(b"CRC mismatch" * 200000); '
                 'sys.stdout.buffer.write(bytes(int(sys.argv[1]))); sys.exit(1)')
        spawn = subprocess.Popen
        for bits in (8, 16):
            def noisy(cmd, **kwargs):
                return spawn([sys.executable, '-c', child, str(3 * bits // 8)], **kwargs)

            with self.subTest(bits=bits), patch.object(subprocess, 'Popen', noisy):
                it = stage.iter_ffv1_frames(__file__, 1, 1, 1, bits=bits)
                self.assertEqual(next(it).shape, (1, 1, 3))
                with self.assertRaisesRegex(stage.CtvError, 'CRC mismatch') as error:
                    next(it)
                self.assertLess(len(str(error.exception)), 600)


class CacheOwnershipTest(unittest.TestCase):
    def test_linked_root_is_neither_written_nor_pruned(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / 'project'
            ts.build_fixture(p)
            outside = Path(td) / 'outside'
            outside.mkdir()
            (p / 'edit' / 'print').symlink_to(outside)
            foreign = outside / ('a' * 64)
            foreign.mkdir()
            r = _assemble(p, p / 'out.mp4', p / 'h.json')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(list(outside.iterdir()), [foreign])
            self.assertIn('跳过底片缓存', r.stdout)

    def test_prune_and_replacement_require_owned_entries(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            ts.build_fixture(p)
            args = (p, p / 'out.mp4', p / 'h.json')
            self.assertEqual(_assemble(*args).returncode, 0)
            root = p / 'edit' / 'print'
            # 同名但无标识的目录：重写与清理都不能删。
            collision = next(root.iterdir())
            (collision / 'print.json').write_text('{}')
            marker = collision / 'keep'
            marker.touch()
            unrelated = root / ('b' * 64)
            unrelated.mkdir()
            foreign = root / '.tmp-export'
            stale = root / ('.tmp-' + 'c' * 64 + '-123-1234567890')
            for d in (foreign, stale):
                d.mkdir()
                os.utime(d, (0, 0))
            r = _assemble(*args)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(marker.exists())
            self.assertTrue(unrelated.exists())
            self.assertTrue(foreign.exists())
            self.assertFalse(stale.exists())


class OptionalCacheTest(unittest.TestCase):
    def test_bad_utf8_metadata_is_a_miss(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            ts.build_fixture(p)
            first = p / 'first.json'
            self.assertEqual(_assemble(p, p / 'a.mp4', first).returncode, 0)
            next((p / 'edit' / 'print').glob('*/print.json')).write_bytes(b'\xff')
            r = _assemble(p, p / 'b.mp4', p / 'second.json')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(len(PrintCacheTest._hits(r)), 5)
            self.assertEqual(first.read_bytes(), (p / 'second.json').read_bytes())

    def test_read_failure_after_one_frame_and_prune_failure_are_optional(self):
        from unittest.mock import patch
        import assemble as asm
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            ts.build_fixture(p)
            first = p / 'first.json'
            self.assertEqual(_assemble(p, p / 'a.mp4', first).returncode, 0)
            real = asm.ctv_stage.iter_ffv1_frames

            def denied(*args, **kwargs):
                if kwargs.get('bits') == 8:
                    yield np.zeros((ts.H, ts.W, 3), np.uint8)
                    raise PermissionError('cache read denied')
                yield from real(*args, **kwargs)

            args = [str(p), '-o', str(p / 'b.mp4'), '--hashes-out', str(p / 'second.json')]
            with patch.object(asm.ctv_stage, 'iter_ffv1_frames', denied), \
                    patch.object(asm, '_prune_print_cache', side_effect=PermissionError('prune denied')), \
                    patch('builtins.print') as log:
                self.assertEqual(asm.main(args), 0)
            self.assertIn('prune denied', str(log.call_args_list))
            self.assertEqual(first.read_bytes(), (p / 'second.json').read_bytes())
            self.assertTrue(np.array_equal(_frames(p / 'a.mp4'), _frames(p / 'b.mp4')))


if __name__ == "__main__":
    unittest.main()
