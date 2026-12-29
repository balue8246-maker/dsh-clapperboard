"""本地像素、定稿依赖和拍前拦截。所有提交使用假适配器，不接真实网关。"""
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import gen
import precheck as pc


class Out(io.StringIO):
    def reconfigure(self, **kwargs):
        pass


class Precheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.frame = self.picture('frame.png')
        self.video = {'kind': 'vid.i2v', 'first_frame': 'frame.png', 'prompt': '慢推', 'shot': 's1'}

    def picture(self, name, fill=228):
        path = self.root / name
        image = Image.new('L', (320, 180), 25)
        ImageDraw.Draw(image).rectangle((80, 45, 239, 134), fill=fill)
        image.save(path)
        return path

    def asset(self, name, fill, private=False):
        path = self.picture(f'{name}-{fill}.png', fill)
        return {'name': name, 'path': str(path), 'sha256': pc.sha256(path), 'private': private}

    def board(self, *assets, **kw):
        (self.root / pc.LOCKS).write_text(json.dumps({'v': 1, 'assets': assets, **kw}))

    def batch(self, job, cny=3):
        return [{'name': 'shot1', 'job': job, 'cap': job['kind'], 'cost': {'cny': cny}}]

    def test_inspect_pixels_and_cli(self):
        good = pc.inspect_still(self.frame, '.25,.25,.5,.5', '16:9')
        self.assertTrue(good['ok'])
        self.assertFalse(good['warnings'])
        self.assertGreater(good['contrast'], 190)
        self.assertFalse(pc.inspect_still(self.frame, aspect='9:16')['ok'])
        self.assertFalse(pc.inspect_still(self.frame, [0, 0, 2, 2])['ok'])
        self.assertFalse(pc.inspect_still(self.root / 'missing.png')['ok'])
        dim = self.picture('dim.png', 41)
        warns = ' '.join(pc.inspect_still(dim, (0, 0, .1, .1))['warnings'])
        self.assertIn('主体太小', warns)
        self.assertIn('背景太接近', warns)
        for value in (0, 128, 255):
            Image.new('L', (320, 180), value).save(self.frame)
            with self.assertRaises(pc.Stop):
                pc.approve_still(self.root, self.frame)
        self.assertFalse((self.root / pc.LOCAL).exists())
        report = self.root / 'report.json'
        with redirect_stdout(Out()):
            self.assertEqual(pc.main(['inspect', str(dim), '--out', str(report)]), 0)
        self.assertTrue(json.loads(report.read_text())['ok'])

    def test_hero_hash_and_sent_board(self):
        batch = self.batch(dict(self.video, hero=True))
        with self.assertRaisesRegex(pc.Stop, '首帧'):
            pc.gate(self.root, batch, as_is='照拍')
        pc.approve_still(self.root, self.frame, shot='s1', note='看清金罐')
        pc.gate(self.root, batch)
        self.picture('frame.png', 185)
        with self.assertRaisesRegex(pc.Stop, '改过图'):
            pc.gate(self.root, batch)
        self.board(confirmed_stills=[{'path': str(self.frame), 'sha256': pc.sha256(self.frame)}])
        pc.gate(self.root, batch)

    def test_private_blocks_path_and_identical_copy_in_all_routes(self):
        secret = self.asset('屏幕', 123, private=True)
        self.board(secret)
        (self.root / 'copy.png').write_bytes(Path(secret['path']).read_bytes())
        for fields in [{'first_frame': secret['path']}, {'last_frame': 'copy.png'}, {'refs': ['copy.png']},
                       {'image': 'copy.png'}, {'reference_videos': [{'path': 'copy.png'}]}]:
            with self.subTest(fields=fields), self.assertRaisesRegex(pc.Stop, '不可外发'):
                pc.gate(self.root, self.batch({'kind': 'img.ref', **fields}), as_is='已看')
        self.picture(Path(secret['path']).name, 222)
        with self.assertRaisesRegex(pc.Stop, '不可外发'):
            pc.check_assets(self.root, {'refs': [secret['path']]})
        self.board(private_files=[secret])  # 未发的候选也受保护，但不算定稿。
        with self.assertRaisesRegex(pc.Stop, '不可外发'):
            pc.check_assets(self.root, {'first_frame': 'copy.png'})

    def test_pending_and_required(self):
        self.board(self.asset('女主', 193), pending_cards=[{'name': '女主', 'draft': True}])
        for declaration in ({'assets': ['女主']}, {'assets': ['眼霜']}, {'require_assets': True}):
            with self.assertRaisesRegex(pc.Stop, '没点发送确认'):
                pc.gate(self.root, self.batch({**self.video, **declaration}))

    def test_route_exclusion_and_nonprivate_refs(self):
        actor, product = self.asset('女主', 201), self.asset('产品', 130, private=True)
        self.board(actor, product)
        locks = pc.load_locks(self.root)
        spec = dict(self.video, assets=['女主'])
        self.assertNotIn('refs', pc.compile_job_assets(spec, locks))
        for key in ('refs', 'reference_videos', 'ref_videos'):
            with self.assertRaisesRegex(pc.Stop, '不能混用'):
                pc.compile_job_assets({**spec, key: ['x']}, locks)
        ready = pc.compile_job_assets({'kind': 'vid.t2v', 'assets': ['女主', '产品']}, locks)
        self.assertEqual(ready['refs'], [actor['path']])
        self.assertNotIn('first_frame', ready)
        self.assertEqual(pc.compile_job_assets(ready, locks)['refs'], ready['refs'])

    def test_change_invalidates_only_dependent_shots(self):
        actor, product = self.asset('女主', 205), self.asset('产品', 180)
        self.board(actor, product)
        pc.approve_still(self.root, self.frame, assets=['女主'])
        other = self.picture('other.png', 99)
        pc.approve_still(self.root, other, assets=['产品'])
        self.board(self.asset('女主', 200), product)
        with self.assertRaisesRegex(pc.Stop, '女主.*过期'):
            pc.gate(self.root, self.batch(self.video))
        with self.assertRaisesRegex(pc.Stop, '过期'):
            pc.approve_still(self.root, self.frame)
        pc.gate(self.root, self.batch(dict(self.video, first_frame='other.png', hero=True)))

    def test_checkpoints_and_precise_stale(self):
        self.assertIsNone(pc.next_question(self.root))
        pc.checkpoint_mode(self.root, 'step')
        self.assertEqual(pc.next_question(self.root).count('？'), 1)
        self.assertNotIn('brief', pc.next_question(self.root))
        with self.assertRaisesRegex(pc.Stop, '记住'):
            pc.gate(self.root, self.batch(self.video), as_is='照拍')
        pc.gate(self.root, self.batch(self.video, 0))
        pc.gate(self.root, self.batch({'kind': 'img.gen'}))
        for shot in ('s1', 's2'):
            for stage in pc.STAGES:
                pc.record_artifact(self.root, stage, shot, self.frame)
                pc.checkpoint_approve(self.root, stage, shot)
        pc.record_artifact(self.root, 'assets', 's1', pc.sha256(self.frame))
        self.assertIsNone(pc.next_question(self.root))
        pc.record_artifact(self.root, 'assets', 's1', 'a'*64)
        scopes = pc.checkpoint_state(self.root)['scopes']
        self.assertEqual(scopes['s1']['brief']['status'], 'approved')
        for stage in ('blocking', 'keyframe', 'motion'):
            self.assertEqual(scopes['s1'][stage]['status'], 'stale')
            self.assertEqual(scopes['s2'][stage]['status'], 'approved')
        self.assertIn('s1', pc.next_question(self.root))
        pc.gate(self.root, self.batch(dict(self.video, shot='s2')))
        with self.assertRaises(pc.Stop):
            pc.gate(self.root, self.batch(self.video))
        pc.checkpoint_mode(self.root, 'auto')
        pc.gate(self.root, self.batch(self.video))

    def run_gen(self, jobs, run, *flags):
        path = self.root / 'jobs.json'
        path.write_text(json.dumps(jobs))
        config = self.root / 'config.json'
        config.write_text('{}')
        args = ['gen.py', str(self.root), str(path), *jobs, '--config', str(config), *flags]
        out, err = Out(), Out()
        fake = {aid: (lambda job, ctx: [], run) for aid in ('mopass:seedance', 'mopass:image')}
        with (patch.dict(os.environ, {'HOME': str(self.root), 'SEEDANCE_API_KEY': 'test', 'MOPASS_BASE_URL': 'https://gateway.example',
                                     'MOPASS_IMAGE_AUTH': 'test', 'MOPASS_API_KEY': 'test'}, clear=True),
              patch.object(sys, 'argv', args), redirect_stdout(out), redirect_stderr(err),
              patch.dict(gen.REGISTRY, fake, clear=True), patch('urllib.request.OpenerDirector.open', side_effect=AssertionError)):
            code = gen.main()
        return code, out.getvalue()+err.getvalue()

    def test_gen_entire_batch_stops_before_budget_then_passes(self):
        calls = []

        def fake(job, ctx):
            calls.append(job)
            ctx.out.write_bytes(b'video')

        video = dict(self.video, provider='mopass:seedance', duration=4, resolution='720p')
        jobs = {'other': video, 'main': dict(video, require_first_frame_ok=True)}
        with patch.object(gen.budget, 'held', side_effect=AssertionError('must not reserve')):
            code, text = self.run_gen(jobs, fake)
        self.assertEqual(code, 1, text)
        self.assertIn('首帧', text)
        self.assertEqual(calls, [])
        self.assertFalse((self.root / 'gen/calls.jsonl').exists())
        self.assertFalse((self.root / '.cb-spend.json').exists())
        pc.approve_still(self.root, self.frame)
        code, text = self.run_gen({'main': jobs['main']}, fake, '--as-is', '镜头已确认')
        self.assertEqual(code, 0, text)
        self.assertEqual(len(calls), 1)
        self.assertNotIn('require_first_frame_ok', calls[0])

    def test_gen_image_records_dependencies_at_submission_not_completion(self):
        original = self.asset('女主', 192)
        self.board(original)
        produced = []

        def fake(job, ctx):
            self.assertEqual(job['refs'], [original['path']])
            self.assertFalse(set(pc.PLAN_FIELDS).intersection(job))
            self.board(self.asset('女主', 124))  # 请求在途时换卡。
            ctx.out.write_bytes(self.frame.read_bytes())
            produced.append(str(ctx.out))

        jobs = {'portrait': {'kind': 'img.gen', 'provider': 'mopass:image', 'assets': ['女主'], 'prompt': '正面'}}
        code, text = self.run_gen(jobs, fake)
        self.assertEqual(code, 0, text)
        self.assertEqual(len(produced), 1)
        row = pc.load_locks(self.root)['stills'][pc.sha256(produced[0])]
        self.assertEqual(row['built_from_assets'], {'女主': original['sha256']})
        with self.assertRaisesRegex(pc.Stop, '过期'):
            pc.gate(self.root, self.batch(dict(self.video, first_frame=produced[0])))

    def test_queued_shot_checks_new_private_flag_before_dispatch(self):
        calls = []

        def fake(job, ctx):
            calls.append(ctx.name)
            ctx.out.write_bytes(b'video')
            self.board({'name': '屏幕', 'private': True, 'path': str(self.frame), 'sha256': pc.sha256(self.frame)})

        video = dict(self.video, provider='mopass:seedance', duration=4, resolution='720p')
        code, text = self.run_gen({'first': video, 'second': video}, fake)
        self.assertEqual(code, 1, text)
        self.assertEqual(calls, ['first'])
        self.assertIn('不可外发', text)
        self.assertEqual(gen.budget.ledger(self.root)['takes'], 1)

    def test_noop_and_dry_run(self):
        batch = self.batch(self.video)
        self.assertEqual(pc.summary(self.root, batch), [])
        self.assertIsNone(pc.gate(self.root, batch))
        video = dict(self.video, provider='mopass:seedance', hero=True)
        code, text = self.run_gen({'main': video}, self.fail, '--dry-run')
        self.assertEqual(code, 0, text)
        self.assertIn('真跑会停', text)
        self.assertFalse((self.root / 'gen').exists())


if __name__ == '__main__':
    unittest.main()
