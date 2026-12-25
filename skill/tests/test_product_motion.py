"""产品镜头在剪辑检查里：真立体、只有镜头在走也放行；拿静图冒充的照样拦。"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(HERE))
import assemble  # noqa: E402

FF = assemble.ctv_splice.FFMPEG if hasattr(assemble.ctv_splice, "FFMPEG") else "ffmpeg"


class Product(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        # 一张带花纹的画面慢慢推近：对齐镜头以后什么都没变
        subprocess.run([FF, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=960x540:r=24:d=1", "-frames:v", "1",
                        str(self.dir / "p.png")], check=True)
        subprocess.run([FF, "-nostdin", "-v", "error", "-loop", "1", "-i", str(self.dir / "p.png"), "-vf",
                        "zoompan=z='1+0.002*on':d=1:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':s=480x270:fps=24", "-frames:v", "96",
                        "-pix_fmt", "yuv420p", str(self.dir / "p.mp4")], check=True)

    def errors(self, **shot):
        cut = {"size": [480, 270], "fps": 24, "shots": [{"id": "s01", "src": "p.mp4", "kind": "blender", "frames": 96, **shot}]}
        return assemble.validate(cut, self.dir)

    def test_four_seconds_of_a_real_product_is_fine(self):
        self.assertEqual(self.errors(motion="product"), [])

    def test_a_still_cannot_call_itself_a_product_shot(self):
        for shot in ({"src": "p.png"}, {"kind": "gen-video"}):
            with self.subTest(shot=shot):
                self.assertTrue(any("motion=product" in e for e in self.errors(motion="product", **shot)))
        self.assertTrue(any("动态 PPT" in e for e in self.errors(motion="plate")))

    def test_the_finished_film_passes_as_product_and_fails_as_a_plate(self):
        for motion, code in (("product", 0), ("plate", 1)):
            with self.subTest(motion=motion):
                table = self.dir / "timeline.json"
                table.write_text(json.dumps({"fps": 24, "frames": 96, "size": [480, 270], "shots": [
                    {"id": "s01", "kind": "blender", "motion": motion, "start": 0, "end": 96, "frames": 96, "start_s": 0, "end_s": 4}]}))
                r = subprocess.run([sys.executable, str(HERE / "motion.py"), str(self.dir / "p.mp4"), "--timeline", str(table),
                                    "--out", str(self.dir / "m.md")], capture_output=True, text=True)
                self.assertEqual(r.returncode, code, r.stdout + r.stderr)

    def test_the_last_check_does_not_call_it_a_still(self):
        for motion, bad in (("product", set()), ("model", {"刀长", "刀长变化"})):
            with self.subTest(motion=motion):
                table = self.dir / "timeline.json"
                table.write_text(json.dumps({"fps": 24, "frames": 96, "size": [480, 270], "shots": [
                    {"id": "s01", "kind": "blender", "motion": motion, "start": 0, "end": 96, "frames": 96, "start_s": 0, "end_s": 4}]}))
                r = subprocess.run([sys.executable, str(HERE / "check.py"), str(self.dir / "p.mp4"), "--timeline", str(table),
                                    "--size", "480x270", "--fps", "24"], capture_output=True, text=True)
                failed = {x.split()[1] for x in r.stdout.splitlines() if x.startswith("FAIL")}
                if motion == "product":
                    failed &= {"最长不动", "不动占比", "刀长", "刀长变化"}
                    self.assertEqual(failed, bad, r.stdout + r.stderr)
                else:
                    self.assertLessEqual(bad, failed, r.stdout + r.stderr)


if __name__ == "__main__":
    unittest.main()
