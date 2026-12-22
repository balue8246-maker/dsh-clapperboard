import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import _env
import doctor
import gen
from providers import common


class PanelTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        env = patch.dict(os.environ, {'HOME': tmp.name}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.panel = self.home / '.config/codetovideo/panel'
        self.panel.mkdir(parents=True)
        self.cat = common.load_catalog()

    def put(self, var):
        value = secrets.token_hex(24)
        (self.panel / (var + '.json')).write_text(json.dumps({'value': value}))
        return value

    def test_gen_default_routes_and_precedence(self):
        var = 'OPENAI_API_KEY'
        first = self.put(var)
        cfg = {'routes': {}}
        env, _ = _env.load_env(cfg)
        self.assertTrue(env.get(var) == first)
        with patch.object(gen, 'local_codex_ok', return_value=(False, '')):
            self.assertEqual(gen.pick(self.cat, cfg, env, 'img.gen', None, {})[0].split(':')[0], 'openai')
            self.put('ARK_API_KEY')
            env, _ = _env.load_env(cfg)
            self.assertEqual(gen.pick(self.cat, cfg, env, 'vid.i2v', None, {})[0].split(':')[0], 'ark')
        user = self.home / 'existing.env'
        second = secrets.token_hex(24)
        user.write_text(var + '=' + second)
        cfg['env_files'] = [str(user)]
        self.assertTrue(_env.load_env(cfg)[0][var] == second)
        os.environ[var] = secrets.token_hex(24)
        self.assertTrue(_env.load_env(cfg)[0][var] == os.environ[var])

    def test_only_selected_free_probe(self):
        env = {k: self.put(k) for k in ('OPENAI_API_KEY', 'ARK_API_KEY', 'ELEVENLABS_API_KEY')}
        with patch.object(doctor, 'free_get', return_value=('ok', '')) as get:
            self.assertEqual(doctor.probe_one(self.cat, 'openai', env)[0], 'ok')
            self.assertEqual(doctor.probe_one(self.cat, 'ark', env)[0], 'skip')
            self.assertEqual(doctor.probe_one(self.cat, 'openai', {})[0], 'no_key')
            self.assertTrue(get.call_count == 1 and get.call_args.args[1] == 'openai')

    def test_no_redirect_or_error_echo(self):
        val = secrets.token_hex(24)
        with patch('urllib.request.build_opener') as make, patch('urllib.request.urlopen', side_effect=OSError(val)):
            make.return_value.open.side_effect = OSError(val)
            result = common.free_get(self.cat, 'openai', {'OPENAI_API_KEY': val})
            self.assertFalse(val in str(result))
            self.assertEqual(result[0], 'down')
            self.assertIsNone(make.call_args.args[0].redirect_request(None, None, 302, '', {}, 'https://example.org'))
            self.assertEqual(make.return_value.open.call_args.args[0].get_method(), 'GET')
