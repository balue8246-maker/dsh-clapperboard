"""剪辑表：未改镜头不重合，缓存故障只影响速度。"""
import errno
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import assemble as asm
import _media


class CutCacheTest(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.p = Path(td.name) / 'project'
        self.cut = self.p / 'cuts' / 'cut_v01.json'
        self.cut.parent.mkdir(parents=True)
        self.out = self.p / 'out' / 'film.mp4'
        self.cache = self.p / 'edit' / 'print' / 'cuts'
        self.timing = self.out.with_suffix('.json')
        self.src = self.p / 'a.png'
        Image.new('RGB', (64, 36), 'red').save(self.src, compress_level=0)
        (self.p / 'frames').mkdir()
        for i in range(6):
            Image.new('RGB', (64, 36), (0, i * 30, 0)).save(self.p / 'frames' / f'{i}.png')
        self.data = {'size': [64, 36], 'fps': 24, 'print': {'grain': 0.025}, 'shots': [
            {'id': 'a', 'src': '../a.png', 'motion': 'info', 'frames': 3,
             'layers': [{'src': '../frames', 'opacity': 0.4}]},
            {'id': 'b', 'src': '../frames', 'in': 3, 'motion': 'info', 'frames': 3}]}
        self.args = [str(self.cut), '-o', str(self.out), '--sheet', str(self.out.with_suffix('.jpg')),
                     '--timing-out', str(self.timing)]

    def render(self, *extra):
        self.cut.write_text(json.dumps(self.data))
        with patch('builtins.print'):
            self.assertEqual(asm.main(self.args + list(extra)), 0)
        return self.out.read_bytes()

    def test_cut_hot_and_length_edit_skip_unmodified_shots(self):
        ref = self.render('--no-print-cache')
        self.assertFalse(self.cache.exists())
        with patch.dict(os.environ, CTV_PRINT_JOBS='2'):
            self.assertEqual(self.render(), ref)
        with patch.object(asm.ctv_stage, 'render_quantized', wraps=asm.ctv_stage.render_quantized) as render:
            self.assertEqual(self.render(), ref)
            self.assertEqual(render.call_count, 0)
            self.data['shots'][0].update(frames=2)
            edited = self.render()
            self.assertEqual(render.call_count, 1)
        self.assertEqual(json.loads(self.timing.read_text())['reused'], 1)
        self.assertEqual(edited, self.render('--no-print-cache'))
        self.assertEqual(len(list(self.cache.glob('*/print.json'))), 2)

    def test_overwrite_same_size_and_time_and_shared_layer_slice(self):
        ref = self.render()
        st = self.src.stat()
        Image.new('RGB', (64, 36), 'blue').save(self.src, compress_level=0)
        self.assertEqual(st.st_size, self.src.stat().st_size)
        os.utime(self.src, ns=(st.st_atime_ns, st.st_mtime_ns))
        new = self.render()
        self.assertNotEqual(new, ref)
        self.assertEqual(json.loads(self.timing.read_text())['reused'], 1)
        Image.new('RGB', (64, 36), 'white').save(self.p / 'frames' / '1.png')
        changed = self.render()
        self.assertNotEqual(changed, new)
        self.assertEqual(json.loads(self.timing.read_text())['reused'], 1)
        self.assertEqual(changed, self.render('--no-print-cache'))

    def test_late_failure_preserves_previous_movie_and_umask(self):
        mask = os.umask(0o027)
        try:
            self.render()
        finally:
            os.umask(mask)
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        for p in before:
            self.assertEqual(p.stat().st_mode & 0o777, 0o640)
        self.data['shots'][0]['frames'] = 2
        with patch.object(asm.ctv_sheet, 'save_grid', side_effect=OSError('disk full')), self.assertRaises(OSError):
            self.render()
        self.assertEqual({p: p.read_bytes() for p in self.out.parent.iterdir()}, before)

    def test_no_partial_movie_on_interrupt(self):
        write = asm.Encoder.write

        def interrupted(enc, frame):
            write(enc, frame)
            if enc.n == 4:
                raise KeyboardInterrupt

        with patch.object(asm.Encoder, 'write', interrupted), self.assertRaises(KeyboardInterrupt):
            self.render()
        self.assertEqual(list(self.out.parent.iterdir()), [])

    def test_cache_links_or_foreign_files_are_not_touched(self):
        outside = self.p.parent / 'outside'
        outside.mkdir()
        for root in (self.cache.parents[1], self.cache.parent, self.cache):
            root.parent.mkdir(exist_ok=True, parents=True)
            root.symlink_to(outside)
            self.render()
            self.assertEqual(list(outside.iterdir()), [])
            self.assertEqual(json.loads(self.timing.read_text())['reused'], 0)
            root.unlink()
        self.render()
        entry = next(self.cache.iterdir())
        marker = entry / 'my-file'
        marker.touch()
        (entry / 'print.json').write_bytes(b'\xff')
        self.render()
        self.assertTrue(marker.exists())
        self.assertEqual(json.loads(self.timing.read_text())['reused'], 1)

    def test_read_error_after_frame_and_prune_error_are_optional(self):
        ref = self.render()

        def broken(*args, **kwargs):
            yield asm.np.zeros((36, 64, 3), asm.np.uint8)
            raise OSError('lost cache')

        with patch.object(asm.ctv_stage, 'iter_ffv1_frames', side_effect=broken) as read, \
                patch.object(asm, '_prune_print_cache', side_effect=OSError('denied')) as prune:
            self.assertEqual(self.render(), ref)
            read.assert_called_once()
            prune.assert_called_once()

    def test_prune_leaves_unrelated_files_even_inside_a_recognized_directory(self):
        self.render()
        old = next(self.cache.iterdir())
        stale = self.cache / ('.tmp-' + 'a' * 64 + '-123-123')
        stale.mkdir()
        for d in (old, stale):
            (d / 'notes').touch()
            os.utime(d, (0, 0))
        self.data['print']['grain'] = 0
        self.render()
        for d in (old, stale):
            self.assertTrue((d / 'notes').exists())

    def test_replacing_source_during_render_cannot_poison_next_hit(self):
        original = self.src.read_bytes()
        ref = self.render('--no-print-cache')
        render = asm.ctv_stage.render_quantized

        def swapped(**kw):
            if kw['source_path'].name == 'a.png' and self.src.read_bytes() == original:
                Image.new('RGB', (64, 36), 'blue').save(self.src)
            yield from render(**kw)

        with patch.object(asm.ctv_stage, 'render_quantized', swapped):
            self.assertNotEqual(self.render(), ref)
        self.src.write_bytes(original)
        self.assertEqual(self.render(), ref)

    def test_source_changed_between_shots_restarts_with_and_without_cache(self):
        self.data['shots'] = [dict(id=id_, src='../a.png', frames=3, motion='info') for id_ in ('a', 'b')]
        write = asm.Encoder.write

        for extra in ([], ['--no-print-cache']):
            with self.subTest(extra=extra):
                Image.new('RGB', (64, 36), 'red').save(self.src)
                self.data['shots'][0]['frames'] = 3
                self.render()
                self.data['shots'][0]['frames'] = 4
                changed = []

                def swap(enc, img):
                    write(enc, img)
                    if not changed:
                        changed.append(True)
                        Image.new('RGB', (64, 36), 'blue').save(self.src)

                with patch.object(asm.Encoder, 'write', swap):
                    got = self.render(*extra)
                self.assertTrue(got == self.render('--no-print-cache'))

    def test_source_changed_repeatedly_keeps_last_good_outputs(self):
        self.render()
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        close = asm.Encoder.close
        changes = []

        def swap(enc):
            close(enc)
            changes.append(1)
            Image.new('RGB', (64, 36), (0, 0, len(changes))).save(self.src)

        with patch.object(asm.Encoder, 'close', swap), self.assertRaisesRegex(asm.CtvError, 'a.png'):
            self.render()
        self.assertEqual(len(changes), 3)
        self.assertEqual(before, {p: p.read_bytes() for p in self.out.parent.iterdir()})

    def test_indirect_hls_segment_overwrite_main_and_layer(self):
        def export(color):
            subprocess.run([_media.FFMPEG, '-v', 'error', '-y', '-f', 'lavfi', '-i',
                            f'color={color}:s=64x36:r=24:d=1', '-c:v', 'libx264', '-f', 'hls',
                            '-hls_segment_filename', 'clip%d.ts', 'list.m3u8'], cwd=self.p, check=True)

        self.data['shots'][0]['layers'][0]['src'] = '../list.m3u8'
        self.data['shots'][1]['src'] = '../list.m3u8'
        export('red')
        manifest = (self.p / 'list.m3u8').read_bytes()
        old = self.render()
        export('blue')
        self.assertEqual(manifest, (self.p / 'list.m3u8').read_bytes())
        new = self.render()
        self.assertFalse(new == old)
        self.assertEqual(json.loads(self.timing.read_text())['reused'], 0)
        self.assertEqual(new, self.render('--no-print-cache'))

    def test_disk_reserve_skips_cache(self):
        free = shutil.disk_usage(self.p)._replace(free=32 * 1024**2)
        with patch.object(shutil, 'disk_usage', return_value=free):
            self.render()
        self.assertFalse(list(self.cache.glob('*/frames.mkv')))

    def test_disk_full_retries_without_removing_concurrent_cache(self):
        ref = self.render('--no-print-cache')
        close = asm.Encoder.close
        attempts = []

        def full(enc):
            close(enc)
            attempts.append(1)
            if len(attempts) == 1:
                meta = next(self.cache.glob('*/print.json'))
                body = json.loads(meta.read_text())
                body['owner'] = 'concurrent-task'
                meta.write_text(json.dumps(body))
                raise OSError(errno.ENOSPC, 'No space left on device')

        with patch.object(asm.Encoder, 'close', full):
            self.assertEqual(self.render(), ref)
        self.assertEqual(len(attempts), 2)
        remaining = list(self.cache.glob('*/print.json'))
        self.assertEqual(len(remaining), 1)
        self.assertEqual(json.loads(remaining[0].read_text())['owner'], 'concurrent-task')

    def test_movie_replace_failure_rolls_back_sidecars(self):
        self.render()
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        self.data['shots'][0]['frames'] = 4
        replace = os.replace

        def deny(src, dst):
            if Path(dst) == self.out:
                raise PermissionError('locked')
            replace(src, dst)

        with patch.object(os, 'replace', deny), self.assertRaises(PermissionError):
            self.render()
        self.assertTrue(before == {p: p.read_bytes() for p in self.out.parent.iterdir()})

    def test_bad_metadata_hints_at_manual_cleanup(self):
        self.render()
        meta = next(self.cache.glob('*/print.json'))
        meta.write_bytes(b'{')
        with patch('builtins.print') as log:
            self.assertEqual(asm.main(self.args), 0)
        self.assertIn('手动', str(log.call_args_list))
        self.assertIn(str(meta.parent), str(log.call_args_list))

    def test_link_fallback_repeat_and_rollback(self):
        self.render('--no-print-cache')
        replace = os.replace

        def locked(src, dst):
            if Path(dst) == self.out:
                raise PermissionError('locked')
            replace(src, dst)

        mask = os.umask(0o027)
        try:
            for code in {errno.ENOTSUP, errno.EOPNOTSUPP, errno.EPERM, errno.EXDEV}:
                with self.subTest(code=code), patch.object(os, 'link', side_effect=OSError(code, 'no link')):
                    self.data['shots'][0]['frames'] = 3
                    self.render('--no-print-cache')
                    before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
                    self.data['shots'][0]['frames'] = 4
                    with patch.object(os, 'replace', locked), self.assertRaisesRegex(PermissionError, 'locked'):
                        self.render('--no-print-cache')
                    self.assertEqual(before, {p: p.read_bytes() for p in self.out.parent.iterdir()})
                    for path in before:
                        self.assertEqual(path.stat().st_mode & 0o777, 0o640)
        finally:
            os.umask(mask)

    def test_all_backups_ready_before_first_replace(self):
        self.render()
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        self.data['shots'][0]['frames'] = 4
        copy = shutil.copyfileobj
        calls = 0

        def stop_on_sheet(src, dst):
            nonlocal calls
            calls += 1
            if calls == 2:
                dst.write(src.read(1024))
                # 在回滚之前检查，模拟此刻被终止，不能靠捕获异常再恢复。
                self.assertEqual(before, {p: p.read_bytes() for p in before})
                raise OSError(errno.ENOSPC, 'disk full')
            copy(src, dst)

        with patch.object(os, 'link', side_effect=OSError(errno.ENOTSUP, 'no link')), \
                patch.object(shutil, 'copyfileobj', stop_on_sheet), self.assertRaises(OSError) as failure:
            self.render()
        self.assertEqual(failure.exception.errno, errno.ENOSPC)
        self.assertEqual(calls, 2)
        self.assertEqual(before, {p: p.read_bytes() for p in self.out.parent.iterdir()})

    def test_copy_mismatch_does_not_publish(self):
        self.render()
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        self.data['shots'][0]['frames'] = 4
        with patch.object(os, 'link', side_effect=OSError(errno.ENOTSUP, 'no link')), \
                patch.object(shutil, 'copyfileobj', lambda src, dst: dst.write(b'?' * len(src.read()))), \
                self.assertRaises(asm.CtvError):
            self.render()
        self.assertEqual(before, {p: p.read_bytes() for p in self.out.parent.iterdir()})

    def test_link_fallback_interrupted_copy_and_symlink(self):
        self.render()
        before = {p: p.read_bytes() for p in self.out.parent.iterdir()}
        with patch.object(os, 'link', side_effect=OSError(errno.ENOTSUP, 'no link')):
            for failure in (KeyboardInterrupt, OSError):
                with patch.object(shutil, 'copyfileobj', side_effect=failure) as copy, self.assertRaises(failure):
                    self.render()
                copy.assert_called_once()
                self.assertEqual(before, {p: p.read_bytes() for p in self.out.parent.iterdir()})
            link = self.out.parent / 'timeline.json'
            link.unlink()
            link.symlink_to(self.src)
            with patch.object(shutil, 'copyfileobj') as copy, self.assertRaises(OSError):
                self.render()
            copy.assert_not_called()
            self.assertTrue(link.is_symlink())

    def test_source_ffmpeg_drains_noisy_stderr(self):
        spawn = subprocess.Popen
        child = ('import signal,sys; signal.alarm(3); sys.stderr.buffer.write(b"E" * 2000000); '
                 'sys.stdout.buffer.write(bytes(3))')
        with patch.object(_media, 'probe', return_value={'streams': [{'codec_type': 'video', 'width': 1, 'height': 1}]}), \
                patch.object(subprocess, 'Popen', lambda cmd, **kw: spawn([sys.executable, '-c', child], **kw)):
            self.assertEqual(len(list(_media.decode('fake.mp4'))), 1)

    def test_movie_and_cache_writer_drain_noisy_stderr(self):
        spawn = subprocess.Popen
        child = ('import signal,sys; signal.alarm(3); sys.stderr.buffer.write(b"E" * 2000000); '
                 'sys.stdin.buffer.read()')
        with patch.object(subprocess, 'Popen', lambda cmd, **kw: spawn([sys.executable, '-c', child], **kw)):
            for writer, opt in ((asm.Encoder, {'nframes': 1}), (asm.ctv_stage.FFV1Writer, {'bits': 8})):
                with self.subTest(writer=writer):
                    enc = writer(self.out, 640, 360, 24, **opt)
                    try:
                        enc.write(asm.np.zeros((360, 640, 3), asm.np.uint8))
                        enc.close()
                    except BaseException:
                        enc.abort()
                        raise
