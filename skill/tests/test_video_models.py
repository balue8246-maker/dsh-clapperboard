"""Offline video provider tests. No real credentials, DNS or HTTP."""
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import budget
import doctor
import gen
from providers import ark, bach, common, dashscope, mopass, resolve_handler, resolve_resume


def reply(**data):
    return 200, json.dumps({'code': 200, 'data': data}).encode()


class VideoModels(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.config = self.root / 'config.json'
        self.config.write_text('{}')
        self.cat = common.load_catalog()
        for p in (patch.dict(os.environ, {'HOME': str(self.root), 'MOPASS_BASE_URL': 'https://gateway.example'}, clear=True),
                  patch('urllib.request.OpenerDirector.open', side_effect=AssertionError('unexpected HTTP')),
                  patch('socket.getaddrinfo', side_effect=AssertionError('unexpected DNS')), patch('time.sleep')):
            p.start()
            self.addCleanup(p.stop)

    def ctx(self, aid='bach:video', **kw):
        return common.Ctx(proj=self.root, out=self.root / 'clip.mp4', name='clip', cap='vid.t2v',
                          catalog=self.cat, adapter=self.cat['adapters'][aid], key='secret-test-key', **kw)

    def test_catalog_and_pricing(self):
        ads = self.cat['adapters']
        self.assertEqual(ads['mopass:seedance']['model'], 'doubao-seedance-2.0')
        self.assertEqual(ads['ark:seedance']['model'], 'doubao-seedance-2-5-260628')
        for aid in ['mopass:seedance', 'ark:seedance', 'mopass:h3', 'mopass:happywan', 'dashscope:happywan', 'bach:video']:
            self.assertIn(ads[aid]['model'], ads[aid]['presets'])
            self.assertIsNotNone(resolve_resume(aid, ads[aid]))
        self.assertEqual(budget.estimate({}, 'dashscope:happywan', 'HappyWan', self.root),
                         budget.estimate({}, 'mopass:happywan', 'HappyWan', self.root))
        self.assertIsNone(budget.estimate({}, 'bach:video', 'Bach-1.0-Pro', self.root)['cny'])

    def test_precedence_across_payloads(self):
        for aid, make in [('mopass:image', lambda j, c: mopass._image_request(j, c)[1]),
                          ('ark:seedream', ark.image_body), ('ark:seedance', ark.video_body),
                          ('mopass:seedance', lambda j, c: mopass.seedance_payload(j, c.proj, c)),
                          ('mopass:h3', lambda j, c: mopass.h3_payload(j, c.proj, c)),
                          ('dashscope:happywan', lambda j, c: dashscope.payload(j, c.proj, c)),
                          ('mopass:happywan', lambda j, c: dashscope.payload(j, c.proj, c)),
                          ('bach:video', lambda j, c: bach.payload_and_prep(j, c)[0])]:
            with self.subTest(aid=aid):
                ctx = self.ctx(aid, config={'models': {aid: ' future '}})
                key = 'model_name' if aid == 'bach:video' else 'model'
                self.assertEqual(make({'prompt': 'x', 'model': ' '}, ctx)[key], 'future')
                self.assertEqual(make({'prompt': 'x', 'model': ' seedance-2.6 '}, ctx)[key], 'seedance-2.6')

    def test_seedance_26_limits(self):
        for suffix, count, images, resolutions in [('', 10, 30, ['720p', '1080p', '4k']), ('-flash', 5, 10, ['720p', '1080p'])]:
            model = 'doubao-seedance-2-6' + suffix + '-261215'
            ctx = self.ctx('ark:seedance')
            job = dict(prompt='x', model=model, duration=30, reference_videos=['https://cdn.example/x.mp4'] * count)
            profile, spec = common.seedance_model_spec(model, self.cat)
            self.assertEqual((profile, spec['reference_image_max_count'], spec['resolutions']), ('2.6' + suffix, images, resolutions))
            self.assertEqual(ark.video_body(dict(job, resolution='720P'), ctx)['duration'], 30)
            for change in [dict(resolution='480p'), dict(draft=True), dict(from_draft='task'), dict(duration=31),
                           dict(reference_videos=job['reference_videos'] * 2), dict(refs=['img'] * (images + 1))]:
                with self.subTest(model=model, change=change), self.assertRaises(common.SeedanceError):
                    ark.video_body({**job, **change}, ctx)
        with self.assertRaisesRegex(common.SeedanceError, '720p, 1080p'):
            ark.video_body(dict(job, resolution='4k'), ctx)

    def test_unknown_model_and_profile_override(self):
        ctx = self.ctx('mopass:seedance')
        job = dict(prompt='x', model='future', duration=60)
        with self.assertRaisesRegex(common.SeedanceError, 'config.json'):
            mopass.seedance_payload(job, ctx.proj, ctx)
        body = mopass._seedance_request(dict(job, custom_model=True), ctx)[0]
        self.assertEqual(body['model'], 'future')
        self.assertNotIn('custom_model', body)
        ctx.config = {'models': {'mopass:seedance': 'future'}}
        self.assertEqual(mopass._seedance_request(job, ctx)[0]['duration'], 60)
        ctx.config['seedance_models'] = {'future': {'match': ['future'], 'duration': {'max_seconds': 10}}}
        with self.assertRaisesRegex(common.SeedanceError, '10'):
            mopass.seedance_payload(job, ctx.proj, ctx)

    def test_custom_adapter_validation(self):
        for change in [dict(protocol='exec'), dict(env=['a;b']), dict(caps=['not-a-cap']), dict(outdir='..'),
                       dict(model=1), dict(presets=[False]), dict(base_url='http://example.org'),
                       dict(base_url='https://localhost'), dict(base_url='https://127.1'), dict(base_url='https://[::1]'),
                       dict(base_url='https://u:p@example.org'), dict(base_url='https://example.org/p?x=1'),
                       dict(base_url='https://example.org/#x'), dict(base_url='https://example.org/../path')]:
            with self.subTest(change=change), self.assertRaises(common.GenError):
                common.apply_custom_adapters(self.cat, {'custom_adapters': {'x': {'protocol': 'ark', 'env': [], **change}}})
        for aid in ['bad/id', '', 'ark:seedance']:
            with self.assertRaises(common.GenError):
                common.apply_custom_adapters(self.cat, {'custom_adapters': {aid: {'protocol': 'ark'}}})

    def test_project_cannot_redirect_machine_keys(self):
        trusted = {'protocol': 'ark', 'env': ['MY_KEY'], 'base_url': 'https://safe.example/api/v3'}
        self.config.write_text(json.dumps({'custom_adapters': {'studio': trusted}}))
        project = self.root / 'ctv.json'
        for change in [{'base_url': 'https://other.example'}, {'env': ['ARK_API_KEY']},
                       dict(protocol='h3', base_url='https://other.example', env=['MY_KEY'])]:
            project.write_text(json.dumps({'custom_adapters': {'studio': change}}))
            with self.assertRaisesRegex(SystemExit, 'custom_adapters'):
                gen.price_batch(self.root, {'v': {'kind': 'vid.t2v'}}, str(self.config))
        project.write_text(json.dumps({'custom_adapters': {'studio': {'model': 'next'}}}))
        self.assertEqual(common.load_config(self.config, self.root)[0]['custom_adapters']['studio'], dict(trusted, model='next'))
        project.write_text(self.config.read_text())
        self.assertEqual(common.load_config(project, self.root)[0]['custom_adapters']['studio'], trusted)

    def test_custom_protocol_routes_create_and_resume(self):
        paths = {'ark': '/contents/generations/tasks', 'dashscope': dashscope.CREATE,
                 'bach': '/video/v2', 'h3': '/v2/video_generation'}
        cfg = {'custom_adapters': {f'studio:{p}': dict(protocol=p, env=[], base_url='https://video.example/prefix/',
                                                       model='custom-id') for p in paths}}
        with patch.object(common, '_check_media_url'):
            common.apply_custom_adapters(self.cat, cfg)
        for protocol, path in paths.items():
            aid = 'studio:' + protocol
            ctx = self.ctx(aid, config=cfg, resume='task-42')
            self.assertEqual(gen.pick(self.cat, cfg, {}, 'vid.t2v', aid, {})[0], aid)
            self.assertEqual(ctx.adapter['provider'], 'custom:' + aid)
            lines = resolve_handler(aid, ctx.adapter)[0]({'prompt': 'x'}, ctx)
            self.assertIn('https://video.example/prefix' + path, lines[0])
            self.assertIn('custom-id', str(lines))
            lines = resolve_resume(aid, ctx.adapter)[0]({}, ctx)
            self.assertIn('https://video.example/prefix', str(lines))
            self.assertNotIn('POST', str(lines))

    def test_doctor_and_price_batch_resolve_same_custom_model(self):
        cfg = {'custom_adapters': {'studio': {'protocol': 'bach'}}, 'routes': {'vid.i2v': ['studio']},
               'models': {'studio': 'configured-id'}}
        self.config.write_text(json.dumps(cfg))
        os.environ['BACH_API_KEY'] = 'test-key-only'
        row = gen.price_batch(self.root, {'v': {'kind': 'vid.i2v'}}, str(self.config))[0]
        self.assertEqual((row['aid'], row['model']), ('studio', 'configured-id'))
        out = io.StringIO()
        with patch.object(sys, 'argv', ['doctor.py', '--config', str(self.config), '--json', '-']), \
                patch.object(doctor, 'detect', return_value={'_where': 'test'}), contextlib.redirect_stdout(out):
            doctor.main()
        self.assertNotIn('test-key-only', out.getvalue())
        caps = json.loads(out.getvalue())['caps']
        self.assertTrue(all('model' in row for row in caps))
        active = next(r for r in caps if r['cap'] == 'vid.i2v')
        self.assertEqual((active['adapter'], active['model'], active['via']), ('studio', 'configured-id', 'custom:studio'))

    def test_custom_endpoint_is_used_for_http_including_keyless(self):
        base = 'https://api.example/prefix'
        cases = [('ark', ark, '/contents/generations/tasks'), ('h3', mopass, '/v2/video_generation'),
                 ('dashscope', dashscope, dashscope.CREATE), ('bach', common, '/video/v2')]
        for protocol, transport, path in cases:
            aid = 'my:' + protocol
            spec = {'protocol': protocol, 'env': [], 'base_url': base, 'model': 'future'}
            with patch.object(common, '_check_media_url'):
                common.apply_custom_adapters(self.cat, {'custom_adapters': {aid: spec}})
            ctx = self.ctx(aid, dry=False)
            ctx.key = None
            with self.subTest(protocol=protocol), patch.object(transport, 'http', return_value=(403, b'{}')) as send:
                with self.assertRaises(common.GenError):
                    resolve_handler(aid, ctx.adapter)[1]({'prompt': 'x'}, ctx)
                self.assertEqual(send.call_args.args[:2], ('POST', base + path))
                self.assertNotIn('Authorization', send.call_args.args[2])
                ctx.key, ctx.resume = 'test-key', 't-1'
                with self.assertRaises(common.GenError):
                    resolve_resume(aid, ctx.adapter)[1]({}, ctx)
                self.assertEqual(send.call_args.args[0], 'GET')
                self.assertTrue(send.call_args.args[1].startswith(base + '/'))
                self.assertEqual(send.call_args.args[2]['Authorization'], 'Bearer test-key')

    def test_failed_upload_never_creates_or_echoes_errors(self):
        ctx = self.ctx(dry=False)
        (self.root / 'a.png').write_bytes(b'png')
        responses = [reply(batch_id='batch-1'), reply(status='TASK_SUCCEEDED', results=[
            {'status': 'TASK_FAILED', 'error_message': ctx.key}])]
        with patch.object(common, 'http', side_effect=responses) as send, self.assertRaises(common.GenError) as caught:
            bach.run({'prompt': 'x', 'first_frame': 'a.png'}, ctx)
        self.assertEqual(send.call_count, 2)
        self.assertNotIn(ctx.key, str(caught.exception))
        self.assertIsNone(ctx.task_id)

    def test_direct_dashscope_without_gateway_and_sanitized_error(self):
        ctx = self.ctx('dashscope:happywan', dry=False)
        with patch.object(dashscope, 'mopass_base', side_effect=AssertionError), patch.object(mopass, 'check_auth') as check, \
                patch.object(dashscope, 'http', return_value=(401, b'{"message":"secret-test-key"}')) as send:
            with self.assertRaises(common.GenError) as caught:
                dashscope.run({'prompt': 'x'}, ctx)
        check.assert_not_called()
        self.assertNotIn(ctx.key, str(caught.exception))
        self.assertEqual(send.call_args.args[1], 'https://dashscope.aliyuncs.com' + dashscope.CREATE)
        self.assertEqual(send.call_args.args[2]['X-DashScope-Async'], 'enable')

    def test_bach_modes_and_ranges(self):
        ctx = self.ctx()
        def body(**kw):
            return bach.payload_and_prep({'prompt': 'x', **kw}, ctx)[0]
        t2v = body()
        self.assertEqual((t2v['model_name'], t2v['input']['task']), ('Bach-1.0-Pro', 't2v'))
        frames = body(first_frame='a.png', last_frame='b.png', duration=16, seed=100000)
        self.assertEqual((frames['input']['task'], frames['input']['aspect_ratio']), ('i2v', 'auto'))
        self.assertIn('b.png', frames['input']['end_image_url'])
        ref = body(refs=['a.png'], ref_videos=['b.mp4'], reference_audios=[{'path': 'c.wav', 'start_time': 1.5}], duration=12.5, ratio='adaptive')
        self.assertEqual([r['type'] for r in ref['input']['reference_inputs']], ['image', 'video', 'audio'])
        self.assertEqual(ref['input']['reference_inputs'][2]['start_time'], 1.5)
        self.assertEqual((ref['input']['task'], ref['input']['task_mode'], ref['input']['aspect_ratio'], ref['input']['duration']),
                         ('r2v', 'auto', 'auto', 12.5))
        edit = body(kind='vid.edit', reference_videos=[{'url': 'https://cdn.example/a.mp4'}], duration=-1)
        self.assertEqual(edit['input']['task_mode'], 'edit')
        self.assertNotIn('duration', edit['input'])
        self.assertNotIn('aspect_ratio', edit['input'])
        ctx.dry = False
        for change in [dict(seed=0), dict(seed=True), dict(seed=100001), dict(resolution='720p'), dict(duration=4),
                       dict(duration=True), dict(duration=17), dict(refs=['a.png'], duration=3), dict(refs=['a.png'], duration=31),
                       dict(first_frame='a.png', refs=['r.png']), dict(task_mode='edit'), dict(ref_videos=[{'url': 'a.mp4'}])]:
            with self.subTest(change=change), patch.object(common, 'http') as send, self.assertRaises(common.GenError):
                body(**change)
            send.assert_not_called()

    def test_bach_upload_dedup_create_poll_download(self):
        ctx = self.ctx(dry=False)
        (self.root / 'x.mov').write_bytes(b'video')
        job = dict(prompt='x', ref_videos=['x.mov', {'path': './x.mov'}])
        responses = [reply(batch_id='batch-1'), reply(status='TASK_PENDING'),
                     reply(status='TASK_SUCCEEDED', results=[{'status': 'TASK_SUCCEEDED', 'image_url': 'https://cdn.example/x.mov'}]),
                     reply(task_id='task-1'), reply(status='TASK_PROCESSING'),
                     reply(status='TASK_SUCCEEDED', video_url='https://cdn.example/out', usage={'video_output': 8})]
        with patch.object(common, 'http', side_effect=responses) as send, patch.object(common, 'download') as get:
            self.assertIn('上传后填', str(bach.plan(job, ctx)))
            send.assert_not_called()
            result = bach.run(job, ctx)
        get.assert_called_once_with('https://cdn.example/out', ctx.out)
        self.assertEqual((ctx.task_id, result['duration_returned']), ('task-1', 8))
        calls = [c.args for c in send.call_args_list]
        self.assertEqual([c[0] for c in calls], ['POST', 'GET', 'GET', 'POST', 'GET', 'GET'])
        self.assertEqual(calls[0][1], bach.BASE + '/batch-upload/commit')
        self.assertIn('multipart/form-data; boundary=', calls[0][2]['Content-Type'])
        self.assertIn(b'name="files"', calls[0][3])
        self.assertIn(b'video/quicktime', calls[0][3])
        self.assertEqual(calls[3][1], bach.BASE + '/video/v2')
        posted = json.loads(calls[3][3])
        self.assertEqual(posted['model_name'], 'Bach-1.0-Pro')
        self.assertEqual(posted['input']['reference_inputs'][1]['url'], 'https://cdn.example/x.mov')

    def test_bach_resume_failed_or_timeout_never_creates(self):
        ctx = self.ctx(dry=False, resume='task-2')
        with patch.object(common, 'http', return_value=reply(status='TASK_FAILED', error_message=ctx.key)) as send:
            with self.assertRaises(common.GenError) as caught:
                bach.resume({}, ctx)
            self.assertTrue(caught.exception.sent and caught.exception.final)
            self.assertNotIn(ctx.key, str(caught.exception))
            self.assertEqual(send.call_args.args[:2], ('GET', bach.BASE + '/video/v2/task-2'))
            ctx.timeout = 0
            with self.assertRaisesRegex(common.GenError, '--resume task-2'):
                bach.resume({}, ctx)
            self.assertEqual(send.call_count, 1)


if __name__ == '__main__':
    unittest.main()
