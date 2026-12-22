"""Offline at the transport boundary; no real token or paid request."""
import io
import json
import os
import socket
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from providers import REGISTRY, common
import gen


class PaidRequests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / 'ref.png').write_bytes(b'image')
        self.cat = common.load_catalog()
        self.value = uuid4().hex

    def cases(self):
        for aid, (_, run) in REGISTRY.items():
            if aid == 'codex-cli':
                continue
            ad = self.cat['adapters'][aid]
            for cap in [ad['caps'][0]] + (['img.ref'] if 'img.ref' in ad['caps'] else []):
                job = {'prompt': 'paper boat'}
                if cap == 'img.ref':
                    job['refs'] = ['ref.png']
                ctx = common.Ctx(proj=self.root, out=self.root / 'result.png', name='shot', cap=cap,
                                 env={}, adapter=ad, catalog=self.cat, key=self.value, dry=False)
                yield aid, run, job, ctx

    def test_reset_after_acceptance_counts_all_creates(self):
        counts, warnings = {}, []
        for aid, run, job, ctx in self.cases():
            label = (aid, ctx.cap)
            accepted = []

            def accept_then_drop(req, *args, **kwargs):
                self.assertEqual(req.get_method(), 'POST')
                accepted.append(req.full_url)
                raise ConnectionResetError('connection reset by peer')

            with patch('urllib.request.OpenerDirector.open', side_effect=accept_then_drop), patch('time.sleep'):
                with self.assertRaises(common.GenError) as caught:
                    run(job, ctx)
            counts[label] = len(accepted)
            if '先别重发' not in str(caught.exception) or '稍后重试' in str(caught.exception):
                warnings.append(label)
        self.assertTrue(all(n == 1 for n in counts.values()), counts)
        self.assertEqual(warnings, [])

    def test_post_timeout_and_server_error_never_replay(self):
        for exc in [TimeoutError(), urllib.error.HTTPError('https://example.org', 503, '', {}, io.BytesIO())]:
            with self.subTest(error=type(exc)), patch('urllib.request.OpenerDirector.open', side_effect=exc) as send:
                with self.assertRaisesRegex(common.GenError, '先别重发'):
                    common.http('POST', 'https://example.org', {}, b'{}')
                self.assertEqual(send.call_count, 1)

    def test_across_providers_no_raw_error(self):
        for aid, run, job, ctx in self.cases():
            raw = json.dumps({'message': 'echo ' + self.value + ' ' + self.value[:10]}).encode()
            error = urllib.error.HTTPError('https://example.org', 400, '', {}, io.BytesIO(raw))
            with self.subTest(adapter=aid, cap=ctx.cap), patch('urllib.request.OpenerDirector.open', side_effect=error):
                with self.assertRaises(common.GenError) as caught:
                    run(job, ctx)
                self.assertFalse(self.value[:10] in str(caught.exception))
                self.assertNotIn('echo', str(caught.exception))

    def test_no_authenticated_redirect(self):
        from email.message import Message
        from urllib.response import addinfourl
        for aid, run, job, ctx in self.cases():
            requests = []

            def redirect(handler, req):
                requests.append(req.full_url)
                headers = Message()
                headers['Location'] = 'https://cdn.example/other'
                response = addinfourl(io.BytesIO(), headers, req.full_url, 302 if len(requests) == 1 else 403)
                response.msg = 'status'
                return response

            with self.subTest(adapter=aid, cap=ctx.cap), patch('urllib.request.HTTPSHandler.https_open', redirect):
                with self.assertRaises(common.GenError):
                    run(job, ctx)
                self.assertEqual(len(requests), 1)

    def test_no_panel_or_shell_key_in_codex_or_wrapper(self):
        from providers import codex_cli
        import _env
        panel = self.root / '.config/codetovideo/panel'
        panel.mkdir(parents=True)
        (panel / 'MOPASS_API_KEY.json').write_text(json.dumps({'value': self.value}))
        with patch.dict(os.environ, {'HOME': str(self.root), 'OPENAI_API_KEY': self.value}, clear=True):
            env, _ = _env.load_env({})
            self.assertIn('MOPASS_API_KEY', env)
            for host in [None, 'box']:
                ctx = common.Ctx(proj=self.root, out=self.root / 'result.png', name='shot', cap='img.gen',
                                 env=env, adapter={}, catalog=self.cat, host_name=host,
                                 host={'run': 'ssh box', 'env': {'OPENAI_API_KEY': self.value}})
                failed = subprocess.CompletedProcess([], 1, '', 'debug ' + self.value)
                with self.subTest(host=host), patch('shutil.which', return_value='codex'), \
                        patch('subprocess.run', return_value=failed) as child:
                    with self.assertRaises(common.GenError) as caught:
                        codex_cli.run({'prompt': 'x'}, ctx)
                    self.assertFalse(self.value in str(caught.exception))
                    self.assertFalse(self.value in str(codex_cli.plan({'prompt': 'x'}, ctx)))
                    self.assertFalse(self.value in str(child.call_args))

    def test_no_film_payload_with_signed_reference(self):
        from providers import mopass
        ctx = common.Ctx(proj=self.root, out=self.root / 'result.mp4', name='shot', cap='vid.t2v',
                         env={}, adapter=self.cat['adapters']['mopass:seedance'], catalog=self.cat,
                         key=uuid4().hex, dry=False)
        url = 'https://cdn.example/video.mp4?sig=' + self.value
        job = {'prompt': 'x', 'reference_videos': [{'url': url}]}
        self.assertFalse(self.value in str(mopass.plan_seedance(job, ctx)))
        with patch.object(mopass, 'http', return_value=(400, b'{}')) as http:
            with self.assertRaises(common.GenError):
                mopass.run_seedance(job, ctx)
            self.assertTrue(self.value.encode() in http.call_args.args[3])
        self.assertFalse((self.root / 'gen/payloads').exists())

    def test_task_name_is_not_a_path(self):
        for name in ['../outside', '/absolute', 'sub/name', r'back\slash', '..']:
            with self.subTest(name=name), self.assertRaises(common.GenError):
                gen.next_out(self.root, 'image', name, 'png', create=False)
        (self.root / 'gen').mkdir()
        (self.root / 'gen/image').symlink_to(self.root.parent)
        with self.assertRaises(common.GenError):
            gen.next_out(self.root, 'image', 'boat', 'png', create=False)

    def test_never_sent_dns_or_refused_is_safe_to_retry(self):
        for aid, run, job, ctx in self.cases():
            attempts = [urllib.error.URLError(socket.gaierror()), ConnectionRefusedError(), ConnectionResetError()]
            with self.subTest(aid=aid), patch('urllib.request.OpenerDirector.open', side_effect=attempts) as send, \
                    patch('time.sleep'):
                with self.assertRaisesRegex(common.GenError, '先别重发'):
                    run(job, ctx)
                self.assertEqual(send.call_count, 3)

    def test_download_host_and_redirect_boundaries(self):
        targets = ['https://localhost/a', 'https://[::1]/v', 'https://box.internal/v',
                   'https://a.local/v', 'https://127.0.0.1/v', 'https://10.0.0.1/v', 'https://127.1/v']
        with patch('urllib.request.getproxies', return_value={'https': 'http://proxy.example'}), \
                patch('urllib.request.proxy_bypass', return_value=False), \
                patch('socket.getaddrinfo', side_effect=AssertionError('proxy must handle DNS')):
            for target in targets:
                with self.subTest(host=target), patch('urllib.request.OpenerDirector.open', return_value=io.BytesIO(b'x')) as send:
                    with self.assertRaises(common.GenError):
                        common.download(target, self.root / 'v.mp4', max_bytes=100)
                    send.assert_not_called()
                req = common.urllib.request.Request('https://cdn.example/v')
                with self.subTest(redirect=target), self.assertRaises(common.GenError):
                    common._HTTPSOnly().redirect_request(req, None, 302, '', {}, target)
        with patch('urllib.request.getproxies', return_value={}), \
                patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', ('192.168.1.10', 443))]), \
                patch('urllib.request.OpenerDirector.open', return_value=io.BytesIO(b'x')) as send:
            with self.assertRaises(common.GenError):
                common.download('https://cdn.example/video', self.root / 'v.mp4', max_bytes=100)
            send.assert_not_called()

    def test_download_media_and_retry(self):
        out = self.root / 'v.mp4'
        url = 'https://cdn.example/video?sig=' + self.value
        with patch('urllib.request.getproxies', return_value={}), \
                patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', ('8.8.8.8', 443))]):
            out.write_bytes(b'original')
            with patch('urllib.request.OpenerDirector.open', return_value=io.BytesIO(b'<html>')):
                with self.assertRaises(common.GenError) as caught:
                    common.download(url, out)
                self.assertFalse(self.value in str(caught.exception))
                self.assertEqual(out.read_bytes(), b'original')
            mp4 = b'\0\0\0\x18ftypisom'
            with patch('urllib.request.OpenerDirector.open', side_effect=[ConnectionResetError(), io.BytesIO(mp4)]) as send, \
                    patch('time.sleep'):
                common.download(url, out)
                self.assertEqual(send.call_count, 2)
                self.assertEqual(out.read_bytes(), mp4)
