"""depth.py 权重下载源：HF_ENDPOINT 最优先 → huggingface.co → hf-mirror.com。

离线单测：用假的下载函数，不联网、不写大文件。

还有给板子看的那几句白话（<片子目录>/.cb-progress.json，progress.py 写）：真要下载之前说一句、下好说一句、
没下成说一句；工具已经在这台机器上就一句不说；没告诉它片子目录（--progress-dir）就不写、也不报错。
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "scripts"))

import depth  # noqa: E402

PAYLOAD = b"fake-model-bytes"
GOOD_SHA = hashlib.sha256(PAYLOAD).hexdigest()
SMALL_FILES = [
    {"name": "model.onnx", "remote": "onnx/model.onnx", "size": len(PAYLOAD), "sha256": GOOD_SHA},
]
# 模块导入时的真实清单（setUp 会把它临时换成小的），用来核「多大」那句白话。
REAL_MODEL_FILES = list(depth.MODEL_FILES)


def good_writer(payload: bytes = PAYLOAD):
    """假的下载函数：把 payload 写进 tmp，返回 (字节数, sha256)。"""

    def download(url: str, tmp: Path):
        tmp = Path(tmp)
        tmp.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(payload)
        return len(payload), hashlib.sha256(payload).hexdigest()

    return download


class EndpointTests(unittest.TestCase):
    def test_default_order_is_huggingface_then_mirror(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HF_ENDPOINT", None)
            self.assertEqual(
                depth.download_endpoints(),
                ["https://huggingface.co", "https://hf-mirror.com"],
            )

    def test_manual_hf_endpoint_keeps_priority(self):
        with mock.patch.dict(os.environ, {"HF_ENDPOINT": "https://my-hf.example/"}):
            eps = depth.download_endpoints()
        self.assertEqual(eps[0], "https://my-hf.example")
        # 手动指定的源先试；它不行时还能退到官方和镜像（去重）。
        self.assertIn("https://huggingface.co", eps)
        self.assertIn("https://hf-mirror.com", eps)
        self.assertEqual(len(eps), len(set(eps)))

    def test_manual_endpoint_equal_to_mirror_is_not_repeated(self):
        with mock.patch.dict(os.environ, {"HF_ENDPOINT": "https://hf-mirror.com/"}):
            eps = depth.download_endpoints()
        self.assertEqual(eps, ["https://hf-mirror.com", "https://huggingface.co"])


class EnsureWeightsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="depth-download-test-")
        self.cache = Path(self.tmp.name) / "cache"
        self.addCleanup(self.tmp.cleanup)
        patcher = mock.patch.object(depth, "MODEL_FILES", SMALL_FILES)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_huggingface_failure_falls_back_to_mirror(self):
        calls = []

        def fake(url: str, tmp: Path):
            calls.append(url)
            if "huggingface.co" in url:
                raise ConnectionResetError("connection reset by peer")
            return good_writer()(url, tmp)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HF_ENDPOINT", None)
            out = depth.ensure_weights(self.cache, quiet=True, download=fake)

        self.assertEqual([u.split("/")[2] for u in calls], ["huggingface.co", "hf-mirror.com"])
        self.assertTrue(out[0]["source"].startswith("https://hf-mirror.com/"))
        self.assertTrue(out[0]["source"].endswith("/onnx/model.onnx"))
        self.assertEqual((self.cache / "model.onnx").read_bytes(), PAYLOAD)
        self.assertEqual(list(self.cache.glob("*.part")), [])

    def test_manual_endpoint_is_tried_first_and_alone_when_it_works(self):
        calls = []

        def fake(url: str, tmp: Path):
            calls.append(url)
            return good_writer()(url, tmp)

        with mock.patch.dict(os.environ, {"HF_ENDPOINT": "https://my-hf.example"}):
            out = depth.ensure_weights(self.cache, quiet=True, download=fake)

        self.assertEqual(
            calls,
            [
                "https://my-hf.example/onnx-community/depth-anything-v2-small-ONNX/resolve/"
                f"{depth.MODEL_REVISION}/onnx/model.onnx"
            ],
        )
        self.assertEqual(out[0]["source"], calls[0])

    def test_bad_checksum_is_not_accepted_and_next_endpoint_is_tried(self):
        calls = []
        bad = b"X" * len(PAYLOAD)

        def fake(url: str, tmp: Path):
            calls.append(url)
            if "huggingface.co" in url:
                return good_writer(bad)(url, tmp)  # 大小对，sha256 不对
            return good_writer()(url, tmp)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HF_ENDPOINT", None)
            out = depth.ensure_weights(self.cache, quiet=True, download=fake)

        self.assertEqual(len(calls), 2)
        self.assertTrue(out[0]["source"].startswith("https://hf-mirror.com/"))
        self.assertEqual((self.cache / "model.onnx").read_bytes(), PAYLOAD)

    def test_all_corrupt_reports_checksum_and_leaves_no_file(self):
        def fake(url: str, tmp: Path):
            return good_writer(b"Z" * len(PAYLOAD))(url, tmp)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HF_ENDPOINT", None)
            with self.assertRaises(depth.DepthError) as caught:
                depth.ensure_weights(self.cache, quiet=True, download=fake)

        message = str(caught.exception)
        self.assertIn("校验", message)
        self.assertIn("sha256", message)
        self.assertFalse((self.cache / "model.onnx").exists())
        self.assertEqual(list(self.cache.glob("*.part")), [])

    def test_all_endpoints_fail_speaks_plain_language(self):
        # 用真实文件清单（2 个文件，共约 94.3 MB）：假下载一调用就抛错，不会真下载。
        calls = []

        def fake(url: str, tmp: Path):
            calls.append(url)
            raise OSError("timed out")

        with mock.patch.object(depth, "MODEL_FILES", REAL_MODEL_FILES), \
             mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HF_ENDPOINT", None)
            with self.assertRaises(depth.DepthError) as caught:
                depth.ensure_weights(self.cache, quiet=True, download=fake)

        message = str(caught.exception)
        # 外行能看懂：哪一步、下什么、多大、能怎么办。
        self.assertIn("换个角度", message)
        self.assertIn("Depth Anything V2 Small", message)
        self.assertIn("94.3 MB", message)
        self.assertIn("~/.cache/clapperboard/depth-anything-v2-small-onnx", message)
        self.assertIn("HF_ENDPOINT", message)
        self.assertIn("huggingface.co", message)
        self.assertIn("hf-mirror.com", message)
        # 第一个文件就把两个地址都试过了；没有留下半截文件。
        self.assertEqual([u.split("/")[2] for u in calls], ["huggingface.co", "hf-mirror.com"])
        self.assertEqual(list(self.cache.glob("*.part")), [])
        self.assertFalse((self.cache / "model.onnx").exists())


PAYLOAD_2 = b"fake-model-data-bytes"
TWO_FILES = SMALL_FILES + [
    {"name": "model.onnx_data", "remote": "onnx/model.onnx_data", "size": len(PAYLOAD_2),
     "sha256": hashlib.sha256(PAYLOAD_2).hexdigest()},
]


def read_progress(proj: Path):
    p = Path(proj) / ".cb-progress.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


class DownloadProgressTests(unittest.TestCase):
    """第一次用要下载工具：板子上那一行（.cb-progress.json）前后各有一句白话。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="depth-progress-test-")
        self.addCleanup(self.tmp.cleanup)
        self.cache = Path(self.tmp.name) / "cache"
        self.proj = Path(self.tmp.name) / "film"
        self.proj.mkdir()
        patcher = mock.patch.object(depth, "MODEL_FILES", TWO_FILES)
        patcher.start()
        self.addCleanup(patcher.stop)
        env = mock.patch.dict(os.environ, {}, clear=False)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("HF_ENDPOINT", None)

    def fake(self, during=None, fail=False):
        payloads = {"model.onnx": PAYLOAD, "model.onnx_data": PAYLOAD_2}

        def download(url: str, tmp: Path):
            if during is not None:
                during.append(read_progress(self.proj))
            if fail:
                raise OSError("timed out")
            return good_writer(payloads[url.rsplit("/", 1)[-1]])(url, tmp)

        return download

    def test_missing_tool_says_one_line_before_and_one_after(self):
        during = []
        with mock.patch.object(depth.progress, "note", wraps=depth.progress.note) as note:
            depth.ensure_weights(self.cache, quiet=True, download=self.fake(during), progress_dir=self.proj)

        self.assertEqual(len(during), 2, "两个文件各下一次")
        self.assertTrue(during[0], "开始下载之前板子上已经有话了")
        self.assertEqual(during[0]["say"], depth.say_downloading())
        self.assertEqual(during[0]["wait"], depth.DOWNLOAD_WAIT_S, "带着最多还要等几秒，板子据此知道它还活着")
        self.assertEqual(during[1], during[0], "第二个文件不再重说一遍")
        after = read_progress(self.proj)
        self.assertEqual(after["say"], depth.SAY_DOWNLOADED)
        self.assertNotIn("wait", after)
        self.assertEqual(note.call_count, 2, "前后各一句，不多说")
        self.assertEqual([p.name for p in self.proj.iterdir()], [".cb-progress.json"])

    def test_only_the_missing_file_is_downloaded_and_still_says_so(self):
        self.cache.mkdir(parents=True)
        (self.cache / "model.onnx").write_bytes(PAYLOAD)
        during = []
        depth.ensure_weights(self.cache, quiet=True, download=self.fake(during), progress_dir=self.proj)
        self.assertEqual(len(during), 1)
        self.assertEqual(during[0]["say"], depth.say_downloading())
        self.assertEqual(read_progress(self.proj)["say"], depth.SAY_DOWNLOADED)

    def test_download_failed_says_so(self):
        with self.assertRaises(depth.DepthError):
            depth.ensure_weights(self.cache, quiet=True, download=self.fake(fail=True), progress_dir=self.proj)
        rec = read_progress(self.proj)
        self.assertEqual(rec["say"], depth.SAY_DOWNLOAD_FAILED)
        self.assertNotIn("wait", rec, "没下成就不再说还要等")

    def test_tool_already_here_says_nothing(self):
        self.cache.mkdir(parents=True)
        (self.cache / "model.onnx").write_bytes(PAYLOAD)
        (self.cache / "model.onnx_data").write_bytes(PAYLOAD_2)

        def never(url: str, tmp: Path):
            raise AssertionError("工具已经在了，不该再下载")

        with mock.patch.object(depth.progress, "note", wraps=depth.progress.note) as note:
            depth.ensure_weights(self.cache, quiet=True, download=never, progress_dir=self.proj)
        self.assertEqual(note.call_count, 0)
        self.assertIsNone(read_progress(self.proj))

    def test_no_progress_dir_writes_nothing_and_does_not_fail(self):
        with mock.patch.object(depth.progress, "note", wraps=depth.progress.note) as note:
            out = depth.ensure_weights(self.cache, quiet=True, download=self.fake())
            with self.assertRaises(depth.DepthError):
                depth.ensure_weights(Path(self.tmp.name) / "cache2", quiet=True, download=self.fake(fail=True))
        self.assertEqual(len(out), 2)
        self.assertEqual(note.call_count, 0)
        self.assertIsNone(read_progress(self.proj))
        self.assertEqual(sorted(p.name for p in Path(self.tmp.name).iterdir()), ["cache", "cache2", "film"])

    def test_progress_dir_that_cannot_be_written_never_gets_in_the_way(self):
        gone = self.proj / "没有这个目录"
        out = depth.ensure_weights(self.cache, quiet=True, download=self.fake(), progress_dir=gone)
        self.assertEqual(len(out), 2)
        self.assertEqual((self.cache / "model.onnx").read_bytes(), PAYLOAD)
        with self.assertRaises(depth.DepthError):
            depth.ensure_weights(Path(self.tmp.name) / "cache2", quiet=True, download=self.fake(fail=True),
                                 progress_dir=gone)

    def test_words_are_plain(self):
        with mock.patch.object(depth, "MODEL_FILES", REAL_MODEL_FILES):
            before = depth.say_downloading()
        self.assertEqual(before, "第一次换角度，要先下载一个工具（约 100 兆），只下这一次")
        self.assertEqual(depth.SAY_DOWNLOADED, "工具下载好了，在算这一镜的远近")
        self.assertEqual(depth.SAY_DOWNLOAD_FAILED, "工具没下载成，检查网络后再点一次")
        for say in (before, depth.say_downloading(), depth.SAY_DOWNLOADED, depth.SAY_DOWNLOAD_FAILED):
            self.assertLessEqual(len(say), 40, say)
            self.assertIsNone(re.search(r"[A-Za-z_/~.:]", say), f"白话里不带模型名、文件名、网址、英文缩写：{say}")


class ProgressDirArgTests(unittest.TestCase):
    """--progress-dir：后台把片子目录告诉 depth.py；不给就不写。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="depth-progress-arg-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.proj = self.root / "film"
        self.proj.mkdir()
        self.image = self.root / "frame.png"
        from PIL import Image
        Image.new("RGB", (8, 8), (10, 20, 30)).save(self.image)
        # infer_depth 一进来就 import onnxruntime；这里不跑推理，放个空壳就够。
        modules = mock.patch.dict(sys.modules, {"onnxruntime": types.ModuleType("onnxruntime")})
        modules.start()
        self.addCleanup(modules.stop)

    def run_main(self, *extra):
        seen = {}

        def fake_ensure(cache_dir, quiet=False, **kwargs):
            seen.update(kwargs)
            seen["called"] = True
            raise depth.DepthError("到这里就够了")

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(depth, "ensure_weights", fake_ensure), redirect_stdout(out), redirect_stderr(err):
            rc = depth.main(["--image", str(self.image), "--out", str(self.root / "d.png"),
                             "--cache-dir", str(self.root / "cache"), *extra])
        self.assertEqual(rc, 1, err.getvalue())
        self.assertTrue(seen.get("called"), err.getvalue())
        return seen

    def test_progress_dir_reaches_the_download_step(self):
        seen = self.run_main("--progress-dir", str(self.proj))
        self.assertEqual(Path(seen["progress_dir"]), self.proj)

    def test_without_it_nothing_is_passed(self):
        seen = self.run_main()
        self.assertIsNone(seen.get("progress_dir"))
        self.assertEqual([p.name for p in self.proj.iterdir()], [])


if __name__ == "__main__":
    unittest.main()
