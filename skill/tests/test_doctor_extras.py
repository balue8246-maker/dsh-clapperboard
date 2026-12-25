"""「高阶功能」的开关：关着就当没有 Blender，哪怕机器上有；开着先用它下的那份。"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import doctor  # noqa: E402

VERSION = doctor.load_catalog()['capabilities']['local.blender']['version']
LINE = next(x for x in doctor.detect_script(None).splitlines() if x.startswith("B=''"))


class Switch(unittest.TestCase):
    def found(self, setting, downloaded):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            (home / '.config/codetovideo').mkdir(parents=True)
            if setting is not None:
                (home / '.config/codetovideo/extras.json').write_text(json.dumps(setting), 'utf-8')
            app = home / f'.cache/clapperboard/blender/{VERSION}/Blender.app/Contents/MacOS/Blender'
            if downloaded:
                app.parent.mkdir(parents=True)
                app.write_text('#!/bin/sh\n', 'utf-8')
                app.chmod(0o755)
            out = subprocess.run(['bash', '-c', 'p(){ printf "%s=%s\\n" "$1" "$2"; }\n' + LINE], capture_output=True, text=True,
                                 env={'HOME': tmp, 'PATH': '/usr/bin:/bin'}, check=True).stdout
            return out.replace(tmp, '~').strip()

    def test_off_means_none_even_with_the_program_there(self):
        self.assertEqual(self.found({'blender': False}, True), 'blender=')

    def test_on_or_never_asked_uses_the_downloaded_one(self):
        for setting in ({'blender': True}, None, {'other': False}):
            with self.subTest(setting=setting):
                self.assertTrue(self.found(setting, True).startswith('blender=~/.cache/clapperboard/blender/'))


if __name__ == '__main__':
    unittest.main()
