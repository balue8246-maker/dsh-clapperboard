"""代理的虚拟 IP 模式下，公网的下载地址要放行，内网的照样拦。"""
import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from providers import common
from providers.common import GenError, _check_media_url

URL = 'https://cdn.example/clip.mp4?sign=private-token'
FAKE = '198.18.0.23'


class FakeIp(unittest.TestCase):
    def check(self, system, public=None, url=URL):
        """system：系统 DNS 给的地址。public：{'A': [...], 'AAAA': [...]}，'none' 是查无此名，None 是几家都连不上。"""
        self.asked = []

        def ask(req, timeout=None):
            self.asked.append(req.full_url)
            if public is None:
                raise OSError('unreachable')
            if public == 'none':
                return io.BytesIO(b'{"Status":3}')
            kind = parse_qs(urlsplit(req.full_url).query)['type'][0]
            rows = [{'type': {'A': 1, 'AAAA': 28}[kind], 'data': ip} for ip in public.get(kind, [])]
            return io.BytesIO(json.dumps({'Status': 0, 'Answer': [{'type': 5, 'data': 'edge.example.'}, *rows]}).encode())

        with contextlib.ExitStack() as stack:
            stack.enter_context(patch('urllib.request.getproxies', return_value={}))
            stack.enter_context(patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', (ip, 443)) for ip in system]))
            stack.enter_context(patch('urllib.request.OpenerDirector.open', side_effect=ask))
            _check_media_url(url)

    def test_public_address_behind_a_fake_one_passes(self):
        self.check([FAKE], {'A': ['93.184.215.14'], 'AAAA': ['2606:2800:21f:cb07:6820:80da:af6b:8b2c']})
        self.check(['2001:2::17'], {'A': ['93.184.215.14']})

    def test_only_the_host_name_is_sent_out(self):
        self.check([FAKE], {'A': ['93.184.215.14']})
        self.assertTrue(self.asked)
        for url in self.asked:
            self.assertIn('name=cdn.example', url)
            self.assertNotIn('private-token', url)
            self.assertNotIn('clip.mp4', url)

    def test_normal_dns_never_asks_anyone_else(self):
        self.check(['93.184.215.14'], None)
        self.assertEqual(self.asked, [])

    def test_private_addresses_are_still_refused(self):
        for name, system, public in [
            ('公共 DNS 指向内网', [FAKE], {'A': ['192.168.1.10']}),
            ('公共 DNS 指向本机', [FAKE], {'A': ['127.0.0.1']}),
            ('公共 DNS 指向内网 v6', [FAKE], {'A': ['93.184.215.14'], 'AAAA': ['fd00::1']}),
            ('公共 DNS 指向云主机元数据', [FAKE], {'A': ['169.254.169.254']}),
            ('公共 DNS 也给假地址', [FAKE], {'A': [FAKE]}),
            ('真内网混在假地址里', [FAKE, '10.0.0.8'], {'A': ['93.184.215.14']}),
            ('只有内网才有的名字', [FAKE], 'none'),
            ('没有地址', [FAKE], {}),
            ('没开代理的内网', ['192.168.1.10'], {'A': ['93.184.215.14']}),
        ]:
            with self.subTest(name), self.assertRaises(GenError):
                self.check(system, public)

    def test_unreachable_dns_refuses_and_says_why(self):
        with self.assertRaises(GenError) as caught:
            self.check([FAKE], None)
        self.assertIn('虚拟 IP', str(caught.exception))
        self.assertEqual(len(self.asked), len(common.PUBLIC_DNS))

    def test_fake_address_written_in_the_url_is_refused(self):
        with self.assertRaises(GenError):
            self.check([FAKE], {'A': ['93.184.215.14']}, url=f'https://{FAKE}/clip.mp4')

    def test_redirect_goes_through_the_same_check(self):
        import urllib.request
        with patch('urllib.request.getproxies', return_value={}), \
                patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', (FAKE, 443))]), \
                patch.object(common, '_public_addresses', return_value=[common.ipaddress.ip_address('10.0.0.8')]) as ask, \
                self.assertRaises(GenError):
            common._HTTPSOnly().redirect_request(urllib.request.Request(URL), None, 302, '', {}, 'https://inside.example/a.mp4')
        ask.assert_called_once_with('inside.example')


if __name__ == '__main__':
    unittest.main()
