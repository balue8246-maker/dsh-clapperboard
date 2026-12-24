"""Wire snapshots from the original adapters, including their CLI defaults."""
import io
import subprocess
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from providers import mopass as mp
from providers.common import Ctx, GenError, env_status, load_catalog, missing_paths, mopass_base, download

IMAGE = 'https://gateway.example/v1/images/generations'
TASKS = 'https://gateway.example/api/v3/contents/generations/tasks'
VIDEO = 'https://cdn.example/clip.mp4'


class MopassWire(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.calls = []
        self.responses = []
        self.cat = load_catalog()
        for p in (patch.dict(os.environ, {'MOPASS_BASE_URL': 'https://gateway.example'}),
                  patch('providers.common._check_media_url'),
                  patch('urllib.request.OpenerDirector.open', side_effect=self.http),
                  patch('subprocess.run', side_effect=AssertionError('unexpected subprocess')), patch('time.sleep')):
            p.start()
            self.addCleanup(p.stop)

    def ctx(self, kind):
        image = kind == 'image'
        return Ctx(proj=self.root, out=self.root / ('a.png' if image else 'a.mp4'), env={},
                   key='dummy', keyname='MOPASS_API_KEY', dry=False, name='a',
                   cap='img.gen' if image else 'vid.t2v', catalog=self.cat,
                   adapter=self.cat['adapters']['mopass:' + kind])

    def http(self, req, *args, **kwargs):
        self.assertEqual(req.get_header('Authorization'), None if req.full_url == VIDEO else 'Bearer dummy')
        self.calls.append((req.get_method(), req.full_url, req.data))
        obj = self.responses.pop(0)
        res = io.BytesIO(obj if isinstance(obj, bytes) else json.dumps(obj).encode())
        res.status = 200
        return res

    def test_image_wire(self):
        for overrides in ({}, {'model': 'custom', 'quality': 'low', 'size': '1024x1024'}):
            ctx = self.ctx('image')
            ctx.out = self.root / ('b.png' if overrides else 'a.png')
            self.responses.append({'data': [{'b64_json': 'UE5H'}]})
            self.assertEqual(mp.run_image({'prompt': ' 雪 ', **overrides}, ctx), {})
            body = dict(model='gpt-image-2', prompt='雪', n=1, size='1536x1024', quality='medium', output_format='png')
            body.update(overrides)
            self.assertEqual(self.calls.pop(), ('POST', IMAGE, json.dumps(body, ensure_ascii=False).encode()))
            self.assertEqual(ctx.out.read_bytes(), b'PNG')

    def test_text_wire(self):
        ctx = self.ctx('seedance')
        done = {'data': {'state': 'done', 'content': {'video_url': VIDEO}, 'seed': 32, 'duration': 5}}
        mp4 = b'\0\0\0\x18ftypisom'
        self.responses = [{'task': {'id': 'T'}}, {'status': 'running'}, done, mp4, done]
        self.assertEqual(mp.run_seedance({'prompt': ' 雪 '}, ctx), dict(task_id='T', seed=32, duration_returned=5))
        body = dict(model='doubao-seedance-2.0', content=[dict(type='text', text='雪')],
                    generate_audio=False, ratio='16:9', duration=5, watermark=False)
        poll = ('GET', TASKS + '/T', None)
        self.assertEqual(self.calls, [('POST', TASKS, json.dumps(body, ensure_ascii=False).encode()),
                                      poll, poll, ('GET', VIDEO, None), poll])
        self.assertEqual(ctx.out.read_bytes(), mp4)
        self.assertFalse((self.root / 'gen/payloads').exists())

    def test_no_sibling_skills(self):
        with patch.dict(os.environ, {'HOME': str(self.root)}):
            for aid in ('mopass:image', 'mopass:seedance'):
                with self.subTest(aid=aid):
                    self.assertEqual(missing_paths(self.cat['adapters'][aid]), [])

    def test_edits_two_refs_in_order(self):
        ctx = self.ctx('image')
        ctx.cap = 'img.ref'
        job = dict(prompt='换角度', refs=['boat.png', 'depth.jpg'], size='1024x1024', quality='low')
        for name in job['refs']:
            (self.root / name).write_bytes(('pixels:' + name).encode())
        dry = str(mp.plan_image(job, ctx))
        self.assertIn('/v1/images/edits', dry)
        self.assertNotIn('dummy', dry)
        self.assertNotIn('pixels:', dry)
        self.responses.append({'data': [{'b64_json': 'UE5H'}]})
        mp.run_image(job, ctx)
        method, url, data = self.calls.pop()
        self.assertEqual((method, url), ('POST', 'https://gateway.example/v1/images/edits'))
        self.assertEqual(data.count(b'name="image[]"'), 2)
        self.assertLess(data.index(b'pixels:boat.png'), data.index(b'pixels:depth.jpg'))
        self.assertIn(b'image/jpeg', data)
        for name, value in dict(model='gpt-image-2', prompt='换角度', size='1024x1024', quality='low').items():
            self.assertIn(f'name="{name}"\r\n\r\n{value}\r\n'.encode(), data)
        self.assertNotIn(b'output_format', data)
        self.assertEqual(ctx.out.read_bytes(), b'PNG')

    def test_no_credentials_in_failure(self):
        ctx = self.ctx('image')
        with patch.object(mp, 'http', return_value=(400, b'{"message":"dummy human face"}')):
            with self.assertRaises(GenError) as caught:
                mp.run_image(dict(prompt='x'), ctx)
            self.assertNotIn('dummy', str(caught.exception))
            self.assertIn('肖像授权', str(caught.exception))
        with patch.object(mp, 'http', side_effect=ValueError('dummy')):
            with self.assertRaises(GenError) as caught:
                mp.run_image(dict(prompt='x'), ctx)
            self.assertNotIn('dummy', str(caught.exception))

    def test_video_download_limits(self):
        out = self.root / 'v.mp4'
        for body in (b'', b'\0\0\0\x18ftypisom'):
            self.responses.append(body)
            with self.assertRaises(GenError):
                download(VIDEO, out, max_bytes=1)
            self.assertFalse(out.exists())
            self.assertFalse(list(out.parent.glob('*.part')))


class FreshHome(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {'HOME': str(self.root), 'PATH': os.environ['PATH'], 'MOPASS_BASE_URL': 'https://gateway.example'}
        self.scripts = Path(__file__).resolve().parents[1] / 'scripts'
        self.config = self.root / '.config/codetovideo/config.json'

    def test_no_config_default_vs_explicit_and_no_key(self):
        jobs = self.root / 'jobs.json'
        jobs.write_text(json.dumps({'test': dict(kind='img.ref', prompt='x', refs=['a.png'])}))
        cmd = [sys.executable, self.scripts / 'gen.py', self.root, jobs, 'test', '--dry-run']
        envfile = self.root / 'demo.env'
        envfile.write_text('MOPASS_API_KEY=dummy')
        for extra, rc in [(['--env-file', envfile], 0), (['--config', self.config], 2), ([], 1)]:
            with self.subTest(rc=rc):
                result = subprocess.run(cmd + extra, env=self.env, capture_output=True, text=True)
                text = result.stdout + result.stderr
                self.assertEqual(result.returncode, rc, text)
                self.assertIn({0: '/images/edits', 2: '配置', 1: 'MOPASS_API_KEY'}[rc], text)
                self.assertNotIn('dummy', text)
                self.assertFalse(self.config.exists())

    def test_doctor_key_only(self):
        import doctor
        for keys, expected in [(['MOPASS_API_KEY'], {'img.gen', 'img.ref', 'vid.i2v', 'vid.flf', 'vid.t2v', 'vid.edit'}),
                               (['MOPASS_IMAGE_AUTH'], {'img.gen', 'img.ref'}),
                               (['MOPASS_VIDEO_AUTH'], {'vid.i2v', 'vid.flf', 'vid.t2v', 'vid.edit'})]:
            with self.subTest(keys=keys), patch.dict(os.environ, self.env, clear=True):
                cat = load_catalog()
                env = dict.fromkeys(keys, 'dummy')
                rows = doctor.evaluate(cat, {}, env, doctor.expand_film(cat, ['promo'], [])[0], {}, {}, {}, {})
                self.assertEqual({r['cap'] for r in rows if r['state'] == '有' and r['cap'].startswith(('img.', 'vid.'))}, expected)
                probe = cat['providers']['mopass']['probe']
                self.assertEqual((probe['method'], probe['path'], probe['auth']), ('GET', '/v1/models', 'bearer'))
                with patch.object(doctor, 'free_get', return_value=('bad_key', 'x')) as get:
                    self.assertEqual(doctor.probe_one(cat, 'mopass', env)[0], 'bad_key')
                    get.assert_called_once()
                self.assertEqual(doctor.probe_one(cat, 'mopass', {})[0], 'no_key')

    def test_gateway_address_only_comes_from_the_process(self):
        """There is no default gateway, and a project or key file must not be able to choose where the key is sent."""
        cat = load_catalog()
        adapter = cat['adapters']['mopass:image']
        for base in ('', 'http://gateway.example', 'https://user@gateway.example', 'https://gateway.example/path'):
            with self.subTest(base=base), patch.dict(os.environ, {**self.env, 'MOPASS_BASE_URL': base}, clear=True):
                self.assertFalse(env_status(adapter, {'MOPASS_API_KEY': 'dummy', 'MOPASS_BASE_URL': 'https://gateway.example'})[0])
                with self.assertRaises(GenError):
                    mopass_base()
