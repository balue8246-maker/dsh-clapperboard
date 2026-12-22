"""Local headless recording; no plugin, network server or actual credentials."""
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest


HERE = Path(__file__).resolve().parent
PAGE = (HERE / 'uirec/page.html').as_uri()
REC = HERE.parent / 'scripts/uirec.mjs'


class Recording(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / 'frames'

    def record(self, url=PAGE, deadline=30000, **options):
        script = self.root / 'shot.mjs'
        data = dict(width=320, height=240, fps=10, duration=.2, actions=[])
        data.update(options)
        script.write_text('export default { url: process.env.CB_URL, ...' + json.dumps(data) + '}')
        env = dict(os.environ, CB_URL=url, TMPDIR=str(self.root), UIREC_TIMEOUT_MS=str(deadline))
        with subprocess.Popen(['node', REC, script, '--out', self.out], env=env, start_new_session=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as p:
            try:
                stdout, stderr = p.communicate(timeout=deadline / 1000 + 5)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)  # don't orphan Chrome on a regression
                p.communicate()
                self.fail('recorder exceeded the real-time deadline + 5s')
            return subprocess.CompletedProcess(p.args, p.returncode, stdout, stderr)

    def test_private_address(self):
        marker = 'abc123' + 'secret'  # deliberately fictitious
        query = f'?token={marker}&view=grid&api%4Bey=otherDummy#auth=fragmentDummy'
        for case in ('navigation', 'eval', 'success'):
            with self.subTest(case=case):
                expr = 'throw new Error(location.href)' if case == 'eval' else '({nested:[location.href]})'
                result = self.record((PAGE + '.missing' if case == 'navigation' else PAGE) + query,
                                     setup=[dict(type='eval', at=0, expr=expr)],
                                     reads=[dict(name='page', expr='"at " + location.href'),
                                            dict(name='length', expr='new URL(location.href).searchParams.get("token").length')])
                self.assertEqual(result.returncode == 0, case == 'success')
                outputs = {'stdout': result.stdout, 'stderr': result.stderr}
                outputs.update({p.name: p.read_bytes() for p in self.out.rglob('*') if p.is_file()})
                for name, blob in outputs.items():
                    for private in (marker, 'otherDummy', 'fragmentDummy'):
                        self.assertFalse(private.encode() in blob, f'private data in {name}')
                if case == 'success':
                    rec = json.loads(outputs['rec.json'])
                    self.assertIn('view=grid', rec['url'])
                    self.assertIn('token=***', rec['url'])
                    self.assertEqual(rec['reads']['length'], len(marker))
                    self.assertEqual(rec['reads']['page'], 'at ' + rec['url'])
                    self.assertEqual(rec['setup'][0]['result']['nested'], [rec['url']])
                else:
                    self.assertIn('view=grid', result.stderr.decode())

    def test_rerecord(self):
        old = {f'{i:06}.png': bytes([i]) for i in range(3)}
        old.update({'rec.json': b'old log', 'poster.png': b'keep'})
        for case in ('navigation', 'middle', 'success'):
            with self.subTest(case=case):
                self.out = self.root / case
                self.out.mkdir()
                for name, blob in old.items():
                    (self.out / name).write_bytes(blob)
                missing = dict(at=.1, type='waitFor', selector='#absent', timeout=.05)
                result = self.record(PAGE + '.missing' if case == 'navigation' else PAGE,
                                     actions=[missing] if case == 'middle' else [])
                after = {p.name: p.read_bytes() for p in self.out.iterdir()}
                self.assertFalse(list(self.root.glob('.uirec-*')))
                if case != 'success':
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('waitFor' if case == 'middle' else '打不开页面', result.stderr.decode())
                    self.assertTrue(after == old, f'old files changed: now {list(after)}')
                else:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(set(after), set(old) - {'000002.png'})
                    self.assertEqual(after['poster.png'], old['poster.png'])
                    self.assertEqual(json.loads(after['rec.json'])['frames'], 2)
                    for i in range(2):
                        self.assertTrue(after[f'{i:06}.png'].startswith(b'\x89PNG'))

    def test_publish_collision_rolls_back(self):
        self.out.mkdir()
        (self.out / '000000.png').write_bytes(b'original')
        (self.out / 'rec.json').write_bytes(b'log')
        (self.out / '000001.png').mkdir()  # collide after moving the first new frame
        result = self.record()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('000001.png', result.stderr.decode())
        self.assertEqual((self.out / '000000.png').read_bytes(), b'original')
        self.assertEqual((self.out / 'rec.json').read_bytes(), b'log')
        self.assertTrue((self.out / '000001.png').is_dir())
        self.assertFalse(list(self.root.glob('.uirec-*')))

    def check_virtual_timer(self, step, **options):
        started = time.monotonic()
        result = self.record(deadline=1000, **options)
        self.assertLess(time.monotonic() - started, 6)
        self.assertNotEqual(result.returncode, 0)
        for hint in (step, '1000', '虚拟', 'waitFor'):
            self.assertIn(hint, result.stderr.decode())
        self.assertFalse(self.out.exists())
        self.assertFalse(list(self.root.glob('.uirec-*')))
        self.assertFalse(list(self.root.glob('uirec-chrome-*')))
        processes = subprocess.check_output(['ps', '-axww', '-o', 'command='])
        self.assertFalse(str(self.root / 'uirec-chrome-').encode() in processes)

    def test_setup_deadline(self):
        self.check_virtual_timer('setup[0]', setup=[dict(at=0, type='eval', expr='new Promise(r=>setTimeout(r,1))')])

    def test_reads_deadline(self):
        self.check_virtual_timer('reads[1]', reads=[dict(name='ok', expr='Promise.resolve(1)'),
                                                    dict(name='late', expr='new Promise(r=>setTimeout(r,1))')])
