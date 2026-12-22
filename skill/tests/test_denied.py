import contextlib
import io
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import gen
from providers import mopass


class AccessTests(unittest.TestCase):
    def test_plot_cache_precedes_matplotlib_import(self):
        import builtins
        import score
        with patch.dict(sys.modules, {'librosa': object()}):
            import music_change as music

        class PlotImport(Exception):
            pass

        original = builtins.__import__

        def intercept(name, *args, **kwargs):
            if name == 'matplotlib':
                self.assertEqual(os.environ.get('MPLCONFIGDIR'), expected)
                raise PlotImport
            return original(name, *args, **kwargs)

        summary = dict(bars=1, changes=0, per30=0, longest=1, rep=0, runs=[])
        with contextlib.ExitStack() as stack:
            stack.callback(os.chdir, os.getcwd())
            os.chdir(self.root)
            stack.enter_context(patch.dict(os.environ))
            stack.enter_context(patch.object(sys, 'argv', ['music_change.py', 'song', '--png', 'out.png']))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            for name, value in [('load', []), ('bars_of', ([(0, 2)], 120)), ('features', []),
                                ('events', []), ('summarize', summary)]:
                stack.enter_context(patch.object(music, name, return_value=value))
            stack.enter_context(patch.object(builtins, '__import__', intercept))
            for fn in [score._plt, music.main]:
                for custom in [None, '/custom']:
                    os.environ.pop('MPLCONFIGDIR', None)
                    if custom:
                        os.environ['MPLCONFIGDIR'] = custom
                    expected = custom or str(Path.cwd() / '.cache/matplotlib')
                    with self.subTest(fn=fn, custom=custom), self.assertRaises(PlotImport):
                        fn()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cfg = self.root / 'config.json'
        self.cfg.write_text('{}')
        self.jobs = self.root / 'jobs.json'
        self.jobs.write_text(json.dumps({'try': dict(kind='img.gen', provider='mopass:image', prompt='dot')}))
        self.key = 'sk-CBTEST-' + secrets.token_hex(16)

    def invoke(self, response, missing=False):
        stream = io.StringIO()
        stream.reconfigure = lambda **kwargs: None
        env = {'HOME': str(self.root), 'MOPASS_BASE_URL': 'https://gateway.example'}
        if not missing:
            env['MOPASS_API_KEY'] = self.key
        with patch.dict(os.environ, env, clear=True), patch.object(sys, 'argv', [
                'gen.py', str(self.root), str(self.jobs), 'try', '--config', str(self.cfg)]), \
                patch.object(mopass, 'http', return_value=response) as call, \
                contextlib.redirect_stdout(stream), contextlib.redirect_stderr(stream):
            code = gen.main()
        self.assertEqual(call.call_count, 0 if missing else 1)
        self.assertFalse(self.key in stream.getvalue())
        return code, stream.getvalue()

    def test_missing(self):
        self.assertIn('还没有填 Mopass', self.invoke(None, missing=True)[1])

    def test_invalid(self):
        msg = self.invoke((401, b'{"message":"Unauthorized API Key"}'))[1]
        self.assertIn('密钥无效', msg)
        self.assertNotIn('没有开通', msg)

    def test_other_auth_errors_do_not_mark_denied_or_suggest_retry(self):
        for status, raw in [(401, b'{}'), (403, b'{"message":"Unauthorized Model"}')]:
            code, msg = self.invoke((status, raw))
            self.assertEqual(code, 1)
            self.assertIn('权限', msg)
            self.assertNotIn('没有开通', msg)
            self.assertNotIn('稍后重试', msg)
            self.assertFalse((self.root / 'gen/.mopass-access.json').exists())

    def test_denied_then_success_despite_verified(self):
        note = self.root / 'gen/.mopass-access.json'
        code, msg = self.invoke((401, b'{"message":"Unauthorized Model"}'))
        self.assertEqual(code, 1)
        self.assertIn('没有开通出图模型', msg)
        self.assertIn('给你密钥的人', msg)
        self.assertNotIn('稍后重试', msg)
        self.assertTrue(json.loads(note.read_text())['img.gen']['denied'])
        self.assertFalse(self.key in note.read_text())
        with patch.object(gen, 'append_verified', side_effect=PermissionError):
            code, msg = self.invoke((200, b'{"data":[{"b64_json":"aGVsbG8="}]}'))
        self.assertEqual(code, 0, msg)
        self.assertIn('跳过', msg)
        self.assertFalse(json.loads(note.read_text())['img.gen']['denied'])

    def test_lock_without_config_writes(self):
        with patch('builtins.open', side_effect=PermissionError), patch.object(Path, 'mkdir', side_effect=PermissionError):
            with gen.mopass_image_lock(self.cfg):
                pass
