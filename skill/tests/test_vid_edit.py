"""改视频（vid.edit）：本地视频直接装进请求；画幅、时长、任务类型只能是编辑那一套，任务里写别的也不听。"""
import base64
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import gen  # noqa: E402
from providers import dashscope  # noqa: E402
from providers.common import GenError, load_catalog  # noqa: E402


class VidEdit(unittest.TestCase):
    def test_a_local_clip_goes_inside_the_request(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "clip.mp4").write_bytes(b"film")
            body = dashscope.payload({"kind": "vid.edit", "video": "clip.mp4", "prompt": "改", "resolution": "720p", "duration": 5, "ratio": "16:9"}, Path(d))
        self.assertEqual(body["input"]["media"], [{"type": "reference_video", "url": "data:video/mp4;base64," + base64.b64encode(b"film").decode()}])
        want = {"reference_task_type": "edit", "ratio": "adaptive", "duration": -1, "resolution": "720P", "audio": False}
        self.assertEqual({k: body["parameters"][k] for k in want}, want)

    def test_no_clip_no_request(self):
        for job in ({"prompt": "改"}, {"prompt": "改", "video": "nowhere.mp4"}):
            with self.subTest(job), self.assertRaises(GenError):
                gen.validate("x", {"kind": "vid.edit", **job}, "vid.edit", Path("/nonexistent"), False)

    def test_only_what_is_wired_says_it_can(self):
        from providers import REGISTRY
        can = [k for k, a in load_catalog()["adapters"].items() if "vid.edit" in a.get("caps", [])]
        self.assertEqual(can, ["mopass:happywan", "dashscope:happywan", "bach:video"])
        for aid in can:
            self.assertIn(aid, REGISTRY)


if __name__ == "__main__":
    unittest.main()
