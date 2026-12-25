# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["numpy", "pillow"]
# ///
"""uv run --script skill/tests/test_product_shot.py (no Blender)."""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import product_shot as shot


class ProductTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.spec = self.root / "product.json"
        self.body = {"shape": "round", "profile": [[2, 0], [2, 7], [1, 9]]}
        self.spec.write_text(json.dumps({"body": self.body}))
        self.app = self.root / "Blender"
        self.app.write_text(
            f"#!{sys.executable}\n"
            + """import os, sys, json, time
from pathlib import Path
root = Path(sys.argv[-1])
assert os.environ['BLENDER_USER_RESOURCES']==os.environ['TMPDIR']==str(root)
home=os.environ['CFFIXED_USER_HOME']
assert home.isascii() and os.environ['HOME']==home and os.path.samefile(home,os.getcwd()), home
Path(os.environ['CALLED']).write_text(json.dumps([os.getpid(),sys.argv,json.loads((root/'job.json').read_text())]))
if os.getenv('BLOCK'):
    (root/'out.mp4').write_bytes(b'incomplete')
    time.sleep(15)
else:
    from PIL import Image
    Image.new('RGBA',(64,64),'red').save(root/'0-00000.png')
"""
        )
        self.app.chmod(0o755)
        env = patch.dict(
            os.environ,
            HOME=str(self.root),
            CLAPPERBOARD_BLENDER=str(self.app),
            TMPDIR=str(self.root),
            CALLED=str(self.root / "called"),
        )
        env.start()
        self.addCleanup(env.stop)
        self.cmd = [sys.executable, "-B", shot.__file__, str(self.spec)]
        self.called = self.root / "called"
        self.config = self.root / ".config/codetovideo/extras.json"
        self.config.parent.mkdir(parents=True)

    def test_examples(self):
        for path in shot.SCENE.parent.glob("*.json"):
            with self.subTest(path=path):
                self.assertEqual(shot.load_job(path, self.root)["frames"], 96)

    def test_label(self):
        Image.new("RGBA", (80, 40), "blue").save(self.root / "ink.png")
        spec = {
            "body": self.body,
            "label": {"image": "ink.png", "bottom": 2, "width": 4},
        }
        self.spec.write_text(json.dumps(spec))
        tag = shot.load_job(self.spec, self.root)["label"]
        self.assertEqual((tag["distance"], tag["height"]), (2, 2))
        spec["label"]["bottom"] = 6
        self.spec.write_text(json.dumps(spec))
        with self.assertRaisesRegex(shot.CtvError, "瓶肩"):
            shot.load_job(self.spec, self.root)

    def test_rejected_before_launch(self):
        for change, field in [
            ({"size": [33, 32]}, "size"),
            ({"frames": True}, "frames"),
            ({"fps": 0}, "fps"),
            ({"body": {"shape": "round", "profile": [[2, 0], [1, 0]]}}, "profile"),
            ({"start": [0, 0, float("nan")]}, "距离"),
            ({"spiin": 1}, "spiin"),
            ({"light": []}, "light"),
        ]:
            with self.subTest(change=change):
                self.spec.write_text(json.dumps({"body": self.body, **change}))
                res = subprocess.run(
                    self.cmd + ["-o", "clip.mp4"],
                    cwd=self.root,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(res.returncode, 1)
                self.assertIn(field, res.stderr)
                self.assertFalse(self.called.exists())

    def test_closed(self):
        self.config.write_text('{"blender":false}')
        res = subprocess.run(
            self.cmd + ["-o", "clip.mp4"],
            cwd=self.root,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 4)
        self.assertIn("高阶功能", res.stderr)
        self.assertFalse(self.called.exists())

    def test_order(self):
        self.config.write_text('{"blender":true}')
        cache = (
            self.root
            / ".cache/clapperboard/blender/5.3.1/Blender.app/Contents/MacOS/Blender"
        )
        cache.parent.mkdir(parents=True)
        system = self.root / "system"
        path = self.root / "bin/blender"
        path.parent.mkdir()
        with (
            patch.object(shot, "APP", system),
            patch.dict(os.environ, PATH=str(path.parent), CLAPPERBOARD_BLENDER=""),
        ):
            self.assertIsNone(shot.blender())
            for dest in (path, system, cache):
                dest.symlink_to(self.app)
                self.assertEqual(shot.blender(), str(dest))
            os.environ["CLAPPERBOARD_BLENDER"] = str(self.app)
            self.assertEqual(shot.blender(), str(self.app))

    def test_still_command(self):
        subprocess.run(
            self.cmd + ["--still", "0.5", "-o", "look.jpg"], cwd=self.root, check=True
        )
        _, cmd, job = json.loads(self.called.read_text())
        self.assertEqual(
            cmd[1:-1],
            [
                "--background",
                "--factory-startup",
                "--disable-autoexec",
                "--python-exit-code",
                "1",
                "--python",
                str(shot.SCENE),
                "--",
            ],
        )
        self.assertEqual(job["times"], [0.5])
        self.assertTrue((self.root / "look.jpg").is_file())

    def test_a_film_folder_with_a_chinese_name(self):
        """主目录路径里有中文，Blender 一启动就崩；片子的文件夹几乎都是中文名。"""
        film = self.root / "晨雾"
        temp = self.root / "临时"
        film.mkdir()
        temp.mkdir()
        subprocess.run(
            self.cmd + ["--still", "0.5", "-o", str(film / "look.jpg")],
            cwd=film,
            env=dict(os.environ, TMPDIR=str(temp)),
            check=True,
        )
        self.assertEqual([p.name for p in film.iterdir()], ["look.jpg"])

    def test_interrupted(self):
        old = self.root / "clip.mp4"
        old.write_bytes(b"previous")
        with subprocess.Popen(
            self.cmd + ["-o", str(old)],
            cwd=self.root,
            env=dict(os.environ, BLOCK="1"),
            stderr=subprocess.PIPE,
        ) as proc:
            limit = time.monotonic() + 5
            while (
                not self.called.exists()
                and time.monotonic() < limit
                and proc.poll() is None
            ):
                time.sleep(0.025)
            proc.terminate()
            _, error = proc.communicate(timeout=6)
            self.assertEqual(proc.returncode, 130, error)
        pid, cmd, _ = json.loads(self.called.read_text())
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)
        self.assertFalse(Path(cmd[-1]).exists())
        self.assertEqual(old.read_bytes(), b"previous")
        self.assertEqual(list(self.root.rglob("*.mp4")), [old])


if __name__ == "__main__":
    unittest.main()
