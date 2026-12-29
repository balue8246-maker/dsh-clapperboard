"""花费上限和省钱的关。全程假网关，不发真请求。"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import budget
import gen

SEED = 'mopass:seedance'
M20 = 'doubao-seedance-2-0-260128'


def job(sec=4, **kw):
    return {'kind': 'vid.t2v', 'provider': SEED, 'model': M20, 'prompt': '纸船漂过水面', 'duration': sec, 'ratio': '9:16', 'resolution': '720p', **kw}


class Price(unittest.TestCase):
    def test_matches_real_bills(self):
        # 27 日真账：720p 9:16 各时长；480p 4:3 一条没带视频、一条带 4 秒参考视频
        for sec, tokens in ((4, 87300), (5, 108900), (6, 130500), (8, 173700), (12, 260100)):
            got = budget.estimate(job(sec), SEED, M20, Path('/'))
            self.assertEqual(got['tokens'], tokens)
            self.assertAlmostEqual(got['cny'], tokens * 46 / 1e6, places=3)
        self.assertEqual(budget.estimate(job(4, ratio='4:3', resolution='480p'), SEED, M20, Path('/'))['tokens'], 39891)
        with patch.object(budget, 'video_seconds', return_value=4.0):
            got = budget.estimate(job(4, ratio='4:3', resolution='480p', reference_videos=[{'path': 'a.mp4'}]), SEED, M20, Path('/'))
        self.assertEqual(got['tokens'], 79371)
        self.assertAlmostEqual(got['cny'], 79371 * 28 / 1e6, places=3)

    def test_unknown_is_not_zero(self):
        for aid, model in (('mopass:h3', 'MiniMax-H3'), (SEED, 'some-new-model')):
            self.assertIsNone(budget.estimate(job(), aid, model, Path('/'))['cny'])
        self.assertIsNone(budget.estimate(job(4, reference_videos=[{'url': 'https://x.example/a.mp4'}]), SEED, M20, Path('/'))['cny'])
        self.assertEqual(budget.estimate({'prompt': 'x'}, 'codex-cli', None, Path('/'))['basis'], 'plan')

    def test_happywan_counts_input(self):
        self.assertAlmostEqual(budget.estimate(job(2), 'mopass:happywan', 'HappyWan', Path('/'))['cny'], 1.2)
        with patch.object(budget, 'video_seconds', return_value=4.0):
            self.assertAlmostEqual(budget.estimate({'video': 'a.mp4', 'duration': -1, 'resolution': '720P'}, 'mopass:happywan', 'HappyWan', Path('/'))['cny'], 4.8)

    def test_dearer_sibling_is_not_priced_as_the_cheap_one(self):
        self.assertIsNone(budget.estimate(job(4), 'mopass:happywan', 'HappyWan-Prime', Path('/'))['cny'])

    def test_returned_usage_wins(self):
        est = budget.estimate(job(4), SEED, M20, Path('/'))
        got = budget.settle(est, 90000)
        self.assertEqual((got['tokens'], got['basis']), (90000, 'returned'))
        self.assertAlmostEqual(got['cny'], 90000 * 46 / 1e6, places=3)


class Capabilities(unittest.TestCase):
    def test_mopass_seedance_480p_is_not_draft(self):
        cat = json.loads((Path(budget.__file__).with_name('capabilities.json')).read_text(encoding='utf-8'))
        ad = cat['providers']['mopass']['adapters']['mopass:seedance']
        self.assertEqual(ad['model'], 'doubao-seedance-2.0')
        self.assertNotIn('draft', (ad.get('subcaps') or {}).get('vid.i2v', []))
        for word in ('480p', '不能无损升正片', 'draft=true', 'from_draft', '仅 2.5'):
            self.assertIn(word, ad['note'])
        profile = cat['seedance_models']['profiles']['2.0']
        self.assertFalse(profile['draft'])
        self.assertFalse(profile['from_draft'])
        self.assertIn('480p', profile['resolutions'])
        # ark:seedance 默认型号是 2.5，草稿档是真的，不该跟着删
        ark = cat['providers']['ark']['adapters']['ark:seedance']
        self.assertEqual(ark['model'], 'doubao-seedance-2-5-260628')
        self.assertIn('draft', ark['subcaps']['vid.i2v'])


class Gate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / 'film'
        self.root.mkdir()
        self.config = Path(tmp.name) / 'config.json'
        self.config.write_text('{"routes": {}}')
        self.sent, self.fail, self.usage, self.lock = [], None, None, threading.Lock()

    def cap(self, n):
        (self.root / budget.CAP).write_text(json.dumps({'cap': n}))

    def fake(self, ctx, path, body=None, timeout=30, refs=()):
        if body is not None:
            with self.lock:
                self.sent.append(body)
                n = len(self.sent)
            if self.fail == 'refused':
                raise gen.GenError('创建失败 HTTP 402', sent=True)
            return {'id': f'cgt-20261227000000-{n:05d}'}
        if self.fail == 'failed':
            return {'status': 'failed'}
        if self.fail == 'slow':
            return {'status': 'running'}
        return {'status': 'succeeded', 'content': {'video_url': 'https://cdn.example/a.mp4'}, 'usage': {'total_tokens': self.usage} if self.usage else {}}

    def run_gen(self, jobs, *names, extra=(), proj=None):
        (self.root / 'jobs.json').write_text(json.dumps(jobs))
        argv = ['gen.py', str(proj or self.root), str(self.root / 'jobs.json'), *names, '--config', str(self.config), *extra]
        out, err = io.StringIO(), io.StringIO()
        out.reconfigure = lambda **_: None
        with patch.object(sys, 'argv', argv), patch.dict(os.environ, {'MOPASS_API_KEY': 'k' * 24, 'MOPASS_BASE_URL': 'https://gw.example'}), \
                patch('providers.mopass._request', self.fake), patch('providers.mopass.download', lambda url, out, *a, **k: Path(out).write_bytes(b'mp4')), \
                patch('time.sleep'), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = gen.main()
        return code, out.getvalue(), err.getvalue()

    def rows(self):
        return budget.calls(self.root)

    def test_no_cap_nothing_changes(self):
        code, _, err = self.run_gen({'a': job()}, 'a')
        self.assertEqual((code, len(self.sent)), (0, 1), err)
        self.assertAlmostEqual(budget.ledger(self.root)['spent'], 4.02, places=2)

    def test_over_cap_submits_nothing_and_asks(self):
        self.cap(10)
        code, _, err = self.run_gen({n: job(need=3.6) for n in 'abc'}, 'a', 'b', 'c')
        self.assertEqual((code, self.sent), (1, []))
        self.assertIn('都没有提交', err)
        ask = json.loads((self.root / budget.ASK).read_text())
        self.assertEqual((ask['count'], ask['cap'], ask['left'], ask['need']), (3, 10, 10, 12.05))
        self.assertEqual(self.rows(), [])
        # 他调高以后，同一条命令就过，问他的那张也收掉
        self.cap(20)
        code, _, err = self.run_gen({n: job(need=3.6) for n in 'abc'}, 'a', 'b', 'c')
        self.assertEqual((code, len(self.sent)), (0, 3), err)
        self.assertFalse((self.root / budget.ASK).exists())

    def test_subfolder_cannot_dodge(self):
        self.cap(3)
        sub = self.root / 'v01'
        sub.mkdir()
        code, _, _ = self.run_gen({'a': job(need=3.6)}, 'a', proj=sub)
        self.assertEqual((code, self.sent), (1, []))
        self.cap(5)
        self.assertEqual(self.run_gen({'a': job(need=3.6)}, 'a', proj=sub)[0], 0)
        self.assertAlmostEqual(budget.ledger(self.root)['spent'], 4.02, places=2)

    def test_plan_fields_never_reach_provider(self):
        self.run_gen({'a': job(need=3.6, scene='河边', shot='船', change='换首帧')}, 'a')
        self.assertFalse(set(budget.PLAN_FIELDS) & set(self.sent[0]))
        self.assertEqual(self.rows()[0]['params']['scene'], '河边')

    def test_refused_and_failed_are_free_timeout_is_not(self):
        for kind, spent in (('refused', 0), ('failed', 0), ('slow', 4.02)):
            with self.subTest(kind):
                (self.root / 'gen' / 'calls.jsonl').unlink(missing_ok=True)
                self.fail = kind
                self.run_gen({'a': job()}, 'a', extra=('--timeout', '0.6'))
                self.assertAlmostEqual(budget.ledger(self.root)['spent'], spent, places=2)

    def test_timed_out_is_resumed_not_shot_again_and_counts_once(self):
        self.fail = 'slow'
        self.run_gen({'a': job()}, 'a', extra=('--timeout', '0.6'))
        self.fail, tid = None, self.rows()[0]['task_id']
        code, _, err = self.run_gen({'a': job()}, 'a')
        self.assertEqual((code, len(self.sent)), (1, 1))
        self.assertIn('--resume ' + tid, err)
        self.assertEqual(self.run_gen({'a': job()}, 'a', extra=('--resume', tid))[0], 0)
        self.assertAlmostEqual(budget.ledger(self.root)['spent'], 4.02, places=2)
        self.assertEqual(self.run_gen({'a': job()}, 'a')[0], 0)          # 取回来以后，想再拍一条是可以的

    def test_real_usage_is_booked(self):
        self.usage = 90000
        self.run_gen({'a': job()}, 'a')
        self.assertEqual(self.rows()[0]['cost']['basis'], 'returned')
        self.assertAlmostEqual(budget.ledger(self.root)['spent'], 4.14, places=2)

    def test_asks_for_length_then_offers_cheaper(self):
        self.cap(100)
        code, _, err = self.run_gen({'a': job()}, 'a')
        self.assertEqual((code, self.sent), (1, []))
        self.assertIn('need', err)
        code, _, err = self.run_gen({'a': job(need=1.8)}, 'a')
        self.assertEqual((code, self.sent), (1, []))
        self.assertIn('¥4.02 变 ¥1.8', err)
        code, _, err = self.run_gen({'a': job(need=1.8)}, 'a', extra=('--as-is', '要和前一镜同一张脸'))
        self.assertEqual((code, len(self.sent)), (0, 1), err)
        self.assertEqual(self.rows()[0]['as_is'], '要和前一镜同一张脸')

    def test_a_cap_never_lets_an_unpriced_video_through(self):
        jobs = {'a': job(-1, need=3.6)}                                  # 时长交给模型定：提交前算不出钱
        code, _, err = self.run_gen(jobs, 'a')                           # 没设上限：照旧
        self.assertEqual(code, 0, err)
        self.cap(100)
        for extra in ((), ('--as-is', '就要这个')):
            code, _, err = self.run_gen(jobs, 'a', extra=extra)
            self.assertEqual((code, len(self.sent)), (1, 1))
            self.assertIn('算不出要多少钱', err)

    @unittest.skipUnless(shutil.which('ffmpeg'), '要 ffmpeg')
    def test_together_is_one_wait_and_one_picture(self):
        # 真的起子进程；网关换成假的，一条故意不成。
        side, clip = self.root.parent / 'side', self.root.parent / 'clip.mp4'
        side.mkdir()
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=90x160:rate=24:duration=2', '-pix_fmt', 'yuv420p', str(clip)], check=True)
        (side / 'sitecustomize.py').write_text(
            'import os, shutil, sys, uuid\n'
            f'sys.path.insert(0, {str(Path(gen.__file__).parent)!r})\n'
            'from providers import mopass\n'
            'def ask(ctx, path, body=None, timeout=30, refs=()):\n'
            '    if body is not None:\n'
            f'        open({str(side)!r} + "/" + ctx.name + "." + uuid.uuid4().hex, "w").close()\n'
            '        return {"id": "cgt-20261227000000-" + ctx.name.ljust(5, "x")}\n'
            '    if ctx.name == "bad": return {"status": "failed"}\n'
            '    return {"status": "succeeded", "content": {"video_url": "https://cdn.example/a.mp4"}, "usage": {"total_tokens": 87300}}\n'
            'mopass._request = ask\n'
            f'mopass.download = lambda url, out, *a, **k: shutil.copy({str(clip)!r}, out)\n')
        self.cap(100)
        with patch.dict(os.environ, {'PYTHONPATH': str(side)}):
            code, out, err = self.run_gen({n: job(need=3.6) for n in ('one', 'two', 'bad')}, 'one', 'two', 'bad', extra=('--together',))
        self.assertEqual(code, 1, out + err)
        self.assertEqual(sorted(p.name.split('.')[0] for p in side.glob('*.*') if p.suffix != '.py' and p.is_file()), ['bad', 'one', 'two'])
        self.assertIn('== bad：没成', out)
        sheets = list((self.root / 'gen' / '_look').glob('*.jpg'))
        self.assertEqual(len(sheets), 1, out + err)
        self.assertIn(str(sheets[0]), out)
        self.assertAlmostEqual(budget.ledger(self.root)['spent'], 8.03, places=2)     # 没成的那条不算钱
        self.assertFalse([r for r in self.rows() if r.get('status') == 'reserved'
                          and r['call_id'] not in {x['call_id'] for x in self.rows() if x.get('status') in ('ok', 'failed')}])

    def test_same_scene_offers_one_take(self):
        batch = [{'name': n, 'job': job(5, need=2, scene='厨房'), 'cap': 'vid.i2v', 'aid': SEED, 'model': M20,
                  'cost': budget.estimate(job(5), SEED, M20, self.root)} for n in ('a', 'b', 'c')]
        got = budget.savings(self.root, batch)
        self.assertTrue(any('镜头1' in line and '7 秒' in line for line in got['lines']), got)
        self.assertGreater(got['share'], .5)

    def test_happywan_1080p_reminds_half_price_with_input_seconds(self):
        j = {'kind': 'vid.t2v', 'provider': 'mopass:happywan', 'reference_task_type': 'reference',
             'ref_videos': ['clay.mp4'], 'duration': 4, 'resolution': '1080p', 'need': 4.0}
        with patch.object(budget, 'video_seconds', return_value=4.0):
            cost = budget.estimate(j, 'mopass:happywan', 'HappyWan', self.root)
            batch = [{'name': 'clay', 'job': j, 'cap': 'vid.t2v', 'aid': 'mopass:happywan', 'model': 'HappyWan', 'cost': cost}]
            self.assertAlmostEqual(cost['cny'], 9.6)
            got = budget.savings(self.root, batch)
            line = next((x for x in got['lines'] if 'HappyWan 1080p' in x), '')
            self.assertIn('参考视频输入 4 秒', line)
            self.assertIn('720p', line)
            self.assertIn('¥4.8', line)
            self.assertAlmostEqual(got['saved'], 4.8)
            self.assertAlmostEqual(got['share'], .5)
            # 换 720p 省一半，超过 WASTE 就先停；有理由照 1080p 拍可以 --as-is
            self.cap(100)
            with self.assertRaises(budget.Stop) as ctx:
                budget.gate(self.root, batch)
            self.assertIn('参考视频输入 4 秒', str(ctx.exception))
            self.assertEqual(budget.gate(self.root, batch, '白模重拍优先保画质')['cap'], 100)

    def test_720p_happywan_is_not_nagged_again(self):
        j = {'kind': 'vid.t2v', 'provider': 'mopass:happywan', 'reference_task_type': 'reference',
             'ref_videos': ['clay.mp4'], 'duration': 4, 'resolution': '720p', 'need': 4.0}
        with patch.object(budget, 'video_seconds', return_value=4.0):
            batch = [{'name': 'clay', 'job': j, 'cap': 'vid.t2v', 'aid': 'mopass:happywan', 'model': 'HappyWan',
                      'cost': budget.estimate(j, 'mopass:happywan', 'HappyWan', self.root)}]
            got = budget.savings(self.root, batch)
        self.assertEqual([x for x in got['lines'] if 'HappyWan 1080p' in x], [])

    def test_fourth_take_needs_a_new_way(self):
        self.cap(100)
        for _ in range(3):
            self.assertEqual(self.run_gen({'a': job(need=3.6)}, 'a')[0], 0)
        code, _, err = self.run_gen({'a': job(need=3.6)}, 'a')
        self.assertEqual((code, len(self.sent)), (1, 3))
        self.assertIn('change', err)
        self.assertEqual(self.run_gen({'a': job(need=3.6, change='拆成两个动作')}, 'a')[0], 0)

    def test_parallel_commands_cannot_both_pass(self):
        self.cap(5)
        batch = [{'name': 'a', 'job': job(need=3.6), 'cap': 'vid.t2v', 'aid': SEED, 'model': M20, 'cost': budget.estimate(job(), SEED, M20, self.root)}]
        code = ("import sys,json;sys.path.insert(0,sys.argv[1]);import budget,gen;from pathlib import Path;r=Path(sys.argv[2]);b=json.loads(sys.argv[3])\n"
                "try:\n  with budget.held(r):\n    budget.gate(r,b);gen.save_call(r,dict(call_id=sys.argv[4],task='a',cap='vid.t2v',adapter=b[0]['aid'],status='reserved',cost=b[0]['cost']))\n  print('in')\n"
                "except budget.Stop: print('out')")
        ps = [subprocess.Popen([sys.executable, '-c', code, str(Path(gen.__file__).parent), str(self.root), json.dumps(batch), str(i)], stdout=subprocess.PIPE, text=True) for i in range(6)]
        self.assertEqual(sorted(p.communicate()[0].strip() for p in ps), ['in'] + ['out'] * 5)

    def test_dry_run_prices_without_writing(self):
        self.cap(3)
        code, out, _ = self.run_gen({'a': job(need=1.8)}, 'a', extra=('--dry-run',))
        self.assertEqual((code, self.sent), (0, []))
        self.assertIn('放不下', out)
        self.assertFalse((self.root / budget.ASK).exists() or (self.root / 'gen').exists() or (self.root / budget.SPEND).exists())


class Preflight(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / 'film'
        self.root.mkdir()

    def batch(self, jobs):
        return [{'name': name, 'job': j, 'cap': 'vid.i2v', 'aid': SEED, 'model': M20,
                 'cost': budget.estimate(j, SEED, M20, self.root)} for name, j in jobs.items()]

    def test_short_film_first_batch_advice_and_per_used_sec(self):
        batch = self.batch({n: job(4, need=3) for n in 'abc'})
        report = budget.preflight(self.root, batch)
        self.assertEqual([t['name'] for t in report['tasks']], ['a', 'b', 'c'])
        t = report['tasks'][0]
        self.assertEqual((t['need'], t['cny_per_used_sec'], t['reference_seconds'], t['resolution']), (3.0, 1.34, 0.0, '720p'))
        self.assertAlmostEqual(t['cny'], 4.0158, places=4)
        self.assertEqual((report['total_need'], report['total_cny'], report['paid_video_shots']), (9.0, 12.05, 3))
        self.assertEqual((report['first_shoot'], report['short_film']), (True, True))
        self.assertEqual(report['advisories'], [budget.ADVICE_SHORT])
        # 已经拍成过一条视频：不再是首次开拍，不再提醒
        (self.root / 'gen').mkdir()
        (self.root / 'gen' / 'calls.jsonl').write_text(json.dumps(
            {'call_id': 'c1', 'task': 'old', 'cap': 'vid.t2v', 'adapter': SEED, 'status': 'ok',
             'cost': {'cny': 4.02, 'tokens': 87300, 'basis': 'returned'}}) + '\n', encoding='utf-8')
        report = budget.preflight(self.root, batch)
        self.assertEqual((report['first_shoot'], report['advisories']), (False, []))

    def test_short_film_needs_three_paid_shots_with_known_need_at_most_20s(self):
        self.assertTrue(budget.preflight(self.root, self.batch({n: job(4, need=5) for n in 'abcd'}))['advisories'])
        self.assertEqual(budget.preflight(self.root, self.batch({n: job(4, need=7) for n in 'abc'}))['advisories'], [])
        self.assertEqual(budget.preflight(self.root, self.batch({n: job(4, need=3) for n in 'ab'}))['advisories'], [])
        mixed = self.batch({n: job(4, need=3) for n in 'abc'})
        mixed[2]['job'] = job(4)
        self.assertEqual(budget.preflight(self.root, mixed)['advisories'], [])

    def test_reference_input_seconds_are_counted_in_cost_per_used_second(self):
        j = {'kind': 'vid.t2v', 'provider': 'mopass:happywan', 'reference_task_type': 'reference',
             'ref_videos': ['clay.mp4'], 'duration': 4, 'resolution': '1080p', 'need': 4.0}
        with patch.object(budget, 'video_seconds', return_value=4.0):
            batch = [{'name': 'walk', 'job': j, 'cap': 'vid.t2v', 'aid': 'mopass:happywan', 'model': 'HappyWan',
                      'cost': budget.estimate(j, 'mopass:happywan', 'HappyWan', self.root)}]
            report = budget.preflight(self.root, batch)
        t = report['tasks'][0]
        self.assertEqual((t['cny'], t['need'], t['cny_per_used_sec'], t['reference_seconds']), (9.6, 4.0, 2.4, 4.0))

    def test_cli_json_lists_tasks_and_advisory(self):
        path = self.root.parent / 'jobs.json'
        path.write_text(json.dumps({n: job(4, need=3) for n in 'abc'}), encoding='utf-8')
        cfg = self.root.parent / 'config.json'
        cfg.write_text('{"routes": {}}', encoding='utf-8')
        out = io.StringIO()
        with patch.object(sys, 'argv', ['budget.py', 'preflight', str(self.root), str(path), '--json', '--config', str(cfg)]), \
                patch.dict(os.environ, {'MOPASS_API_KEY': 'k' * 24, 'MOPASS_BASE_URL': 'https://gw.example'}), \
                contextlib.redirect_stdout(out):
            code = budget.main()
        self.assertEqual(code, 0)
        report = json.loads(out.getvalue())
        self.assertEqual((report['total_need'], report['paid_video_shots'], report['short_film'], report['first_shoot']),
                         (9.0, 3, True, True))
        self.assertEqual(report['advisories'], [budget.ADVICE_SHORT])
        self.assertEqual(report['tasks'][0]['cny_per_used_sec'], 1.34)


if __name__ == '__main__':
    unittest.main()
