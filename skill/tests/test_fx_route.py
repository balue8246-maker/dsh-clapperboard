import os
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(ROOT))
import gen
import doctor


class Routes(unittest.TestCase):
    def test_remote_preflight_matches_pick_and_never_retries_a_forced_provider(self):
        cat = doctor.load_catalog()
        level = doctor.expand_film(cat, ['promo'], [])[0]
        cap = 'img.gen'
        env = {'MOPASS_API_KEY':'sk-CBTEST-gateway'}
        remote = 'codex-cli@box'
        for login, backup, target in [('no', True, 'mopass:image'), ('yes', True, 'codex-cli'),
                                      ('no', False, None), ('timeout', True, 'mopass:image')]:
            cfg = {'hosts':{'box':{'run':'false'}}, 'routes':{cap:[remote] + (['mopass:image'] if backup else [])}}
            det = {'_where':'box','codex_login':login,'codex':'codex'}
            with self.subTest(login=login, backup=backup), patch.object(doctor,'detect',return_value=det):
                rows = doctor.evaluate(cat,cfg,env,level,{}, {'box':det},{},{})
                selected = next(r for r in rows if r['cap']==cap)['usable']
                self.assertEqual(selected[0]['id'] if selected else None,target)
                if target:
                    self.assertEqual(gen.pick(cat,cfg,env,cap,None,{})[0],target)
                else:
                    with self.assertRaises(gen.RouteError):
                        gen.pick(cat,cfg,env,cap,None,{})
                if login != 'yes':
                    with self.assertRaises(gen.RouteError):
                        gen.pick(cat,cfg,env,cap,remote,{})

    def test_restricted_and_ordered(self):
        cat = doctor.load_catalog()
        level = doctor.expand_film(cat, ['promo'], [])[0]
        env = {'MOPASS_API_KEY': 'sk-CBTEST-gateway'}
        for cap in ['img.gen', 'img.ref']:
            for allow in [['openai:image'], ['codex-cli'], ['openai:image', 'mopass'], []]:
                with self.subTest(cap=cap, allow=allow), patch.object(gen, 'local_codex_ok', return_value=(False, '')):
                    cfg = {'routes': {cap: allow}}
                    rows = doctor.evaluate(cat, cfg, env, level, {}, {}, {}, {})
                    row = next(r for r in rows if r['cap'] == cap)
                    if len(allow) == 1:
                        with self.assertRaises(gen.RouteError):
                            gen.pick(cat, cfg, env, cap, None, {})
                        self.assertEqual(row['state'], '缺')
                        self.assertEqual(row['alternative'], 'mopass:image')
                        self.assertIn('Mopass', doctor.route_text(row, cat))
                    else:
                        self.assertEqual(row['usable'][0]['id'], gen.pick(cat, cfg, env, cap, None, {})[0])

    def test_platform(self):
        for name in ['doctor.py', 'gen.py']:
            with self.subTest(name=name), patch.dict(sys.modules, {'fcntl': None}):
                with self.assertRaisesRegex(SystemExit, '只支持 Mac'):
                    runpy.run_path(str(ROOT / name))
