#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""本机造画面，不调生成服务。"""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cv2 as cv
import numpy as np

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import budget
import clay_people
import clay_shot as cs
import deliver


def ff(*args):
    subprocess.run([cs.FFMPEG, '-nostdin', '-v', 'error', *args], check=True)


class ClayShotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        d = cls.d = Path(tmp.name).resolve()
        cls.work = d / 'walk'
        ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:r=24:d=1', d / 'src.mp4')
        cls.cut = {'fps': 24, 'size': [320, 180], 'audio': {'src': 'src.mp4'}, 'shots': [
            {'id': 'a', 'src': 'src.mp4', 'frames': 8},
            {'id': 'b', 'src': 'src.mp4', 'frames': 16, 'in': 8, 'seq_fps': 24,
             'layers': [{'src': 'extra.png'}], 'texts': [{'text': '开门', 'box': [0, 0, .2, .2]}]}]}
        cs.save(d / 'cut.json', cls.cut)
        scene = {'v': 1, 'fps': 24, 'frames': 16, 'size': [320, 180],
                 'people': {'guest': {'name': '客人', 'keys': [{'f': 0, 'at': [-1.1, 1]}, {'f': 15, 'at': [-.6, 1]}]}},
                 'camera': {'keys': [{'f': 0, 'at': [0, -4, 1], 'look': [0, 1, 1], 'lens': 30}]}}
        cs.save(d / 'scene.json', scene)
        cls.scene = d / 'scene_src.json'          # 别的测试会清空 d/scene.json，新增测试用这份原件
        cs.save(cls.scene, scene)
        cs.write_rgb(d / 'extra.png', np.zeros((32, 32, 3), np.uint8))
        cs.main(['plan', '--cut', str(d / 'cut.json'), '--shot', 'b', '--clay', str(d / 'scene.json'),
                 '--look', '门口的客人，蓝衣，暖光', '--ref', str(d / 'extra.png'), '-o', str(cls.work)])

    def test_plan(self):
        job = cs.load_json(self.work / 'job.json', '任务')['walk']
        for key, value in dict(kind='vid.t2v', provider='mopass:happywan', reference_task_type='reference',
                               duration=4, resolution='1080p', return_last_frame=False, generate_audio=False).items():
            self.assertEqual(job[key], value)
        self.assertEqual(job['refs'][1:], [str(self.d / 'extra.png')])
        mid = list(cs.decode(self.d / 'src.mp4'))[16]
        self.assertLess(cv.absdiff(mid, cs.read_rgb(job['refs'][0])).mean(), 6)
        frames = list(cs.decode(job['ref_videos'][0]))
        self.assertEqual(len(frames), 96)
        self.assertLess(cv.absdiff(frames[15], frames[-1]).mean(), 1)
        self.assertGreater(cv.absdiff(frames[0], frames[-1]).mean(), 1)
        self.assertTrue((self.work / 'look.jpg').is_file())
        for phrase in ('视频1', '图1', '图2只补长相', '蓝衣', '不要黑边', '不要字幕和水印', '除了上面写明的字'):
            self.assertIn(phrase, job['prompt'])

    def test_plan_carries_need_shot_scene_and_resolution(self):
        job = cs.load_json(self.work / 'job.json', '任务')['walk']
        self.assertEqual((job['need'], job['shot'], job['resolution']), (0.67, 'b', '1080p'))
        self.assertNotIn('scene', job)
        # 剪辑表这一镜自带 scene：不传 --scene 就继承；命令行传了以命令行为准
        cut = {'fps': 24, 'size': [320, 180], 'audio': {'src': 'src.mp4'}, 'shots': [
            {'id': 'a', 'src': 'src.mp4', 'frames': 8},
            {'id': 'b', 'src': 'src.mp4', 'frames': 16, 'in': 8, 'seq_fps': 24, 'scene': '门口'}]}
        cs.save(self.d / 'cut_scene.json', cut)
        cs.main(['plan', '--cut', str(self.d / 'cut_scene.json'), '--shot', 'b', '--clay', str(self.scene),
                 '--look', '门口的客人', '-o', str(self.d / 'scene_inherited')])
        got = cs.load_json(self.d / 'scene_inherited' / 'job.json', '任务')['scene_inherited']
        self.assertEqual((got['scene'], got['need'], got['shot'], got['resolution']), ('门口', 0.67, 'b', '1080p'))
        cs.main(['plan', '--cut', str(self.d / 'cut_scene.json'), '--shot', 'b', '--clay', str(self.scene),
                 '--look', '门口的客人', '--scene', '窗边', '--resolution', '720p', '-o', str(self.d / 'scene_cli')])
        got = cs.load_json(self.d / 'scene_cli' / 'job.json', '任务')['scene_cli']
        self.assertEqual((got['scene'], got['need'], got['shot'], got['resolution']), ('窗边', 0.67, 'b', '720p'))

    def test_plan_cost_hint_and_cap_gate(self):
        # 成片 4 秒 + 白模参考视频输入 4 秒：1080p ¥9.60，720p ¥4.80
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            cs.main(['plan', '--cut', str(self.d / 'cut.json'), '--shot', 'b', '--clay', str(self.scene),
                     '--look', '门口的客人', '-o', str(self.d / 'priced')])
        self.assertIn('估价约 ¥9.60（1080p，含白模参考视频；要省一半可换 --resolution 720p，约 ¥4.80）。', out.getvalue())
        job = cs.load_json(self.d / 'priced' / 'job.json', '任务')['priced']
        self.assertEqual(job['need'], 0.67)
        est = budget.estimate(job, 'mopass:happywan', 'HappyWan', self.d)
        self.assertAlmostEqual(est['cny'], 9.6)
        self.assertAlmostEqual(budget.estimate({**job, 'resolution': '720p'}, 'mopass:happywan', 'HappyWan', self.d)['cny'], 4.8)

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            cs.main(['plan', '--cut', str(self.d / 'cut.json'), '--shot', 'b', '--clay', str(self.scene),
                     '--look', '门口的客人', '--resolution', '720p', '-o', str(self.d / 'priced720')])
        self.assertIn('估价约 ¥4.80（720p，含白模参考视频；要更省可换 --resolution 480p，约 ¥2.40）。', out.getvalue())

        # 4 秒整镜（96 帧）720p：need=4，不缩时也不降档；设了上限的片里，gate 不再因为缺 need 拦停。
        ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:r=24:d=4', self.d / 'src4.mp4')
        cs.save(self.d / 'scene4.json', {'v': 1, 'fps': 24, 'frames': 96, 'size': [320, 180],
                'people': {'guest': {'name': '客人', 'keys': [{'f': 0, 'at': [0, 1]}, {'f': 95, 'at': [0, 1]}]}},
                'camera': {'keys': [{'f': 0, 'at': [0, -4, 1], 'look': [0, 1, 1], 'lens': 30}]}})
        cs.save(self.d / 'cut4.json', {'fps': 24, 'size': [320, 180], 'audio': {'src': 'src4.mp4'},
                'shots': [{'id': 'long', 'src': 'src4.mp4', 'frames': 96}]})
        cs.main(['plan', '--cut', str(self.d / 'cut4.json'), '--shot', 'long', '--clay', str(self.d / 'scene4.json'),
                 '--look', '空镜', '--resolution', '720p', '-o', str(self.d / 'long720')])
        long_job = cs.load_json(self.d / 'long720' / 'job.json', '任务')['long720']
        self.assertEqual((long_job['need'], long_job['shot'], long_job['resolution'], long_job['duration']), (4.0, 'long', '720p', 4))
        root = self.d / 'film_cap'
        root.mkdir()
        (root / budget.CAP).write_text(json.dumps({'cap': 100}), encoding='utf-8')
        batch = [{'name': 'long720', 'job': long_job, 'cap': 'vid.t2v', 'aid': 'mopass:happywan', 'model': 'HappyWan',
                  'cost': budget.estimate(long_job, 'mopass:happywan', 'HappyWan', root)}]
        self.assertAlmostEqual(batch[0]['cost']['cny'], 4.8)
        self.assertEqual(budget.savings(root, batch)['blank'], [])
        self.assertEqual(budget.gate(root, batch)['cap'], 100)

    def test_what_he_posed_comes_first_in_the_words(self):
        """写在末尾会被「右手搭着门把」盖过去，所以开头先说一遍。没动过人的那份照旧，一个字不多。"""
        scene = cs.load_json(self.work / 'scene.json', '白模')
        scene['people']['guest']['keys'][1]['rh'] = [.4, -.1, 1.5]
        cs.save(self.d / 'hand.json', {**scene, 'his': [{'path': 'guest.rh', 'f': 15, 'v': {}}]})
        cs.main(['plan', '--cut', str(self.d / 'cut.json'), '--shot', 'b', '--clay', str(self.d / 'hand.json'), '--look', '客人的右手搭着门把', '-o', str(self.d / 'hand')])
        prompt = cs.load_json(self.d / 'hand' / 'job.json', '任务')['hand']['prompt']
        act = '结尾，客人的右手抬到脸那么高'
        self.assertEqual(prompt.count(act), 2)
        self.assertLess(prompt.index(act), prompt.index('搭着门把'))
        self.assertNotIn('动作', cs.load_json(self.work / 'job.json', '任务')['walk']['prompt'].replace('动作时间', ''))

    def apply(self, video, expect):
        out, cut = self.d / (video + '.mp4'), self.d / (video + '.json')
        args = ['apply', self.work, '--edited', self.d / video, '-o', out, '--cut-out', cut]
        result = subprocess.run([sys.executable, cs.__file__, *args], capture_output=True, text=True)
        self.assertEqual(result.returncode, expect, result.stdout + result.stderr)
        self.assertEqual(out.exists(), not expect)
        self.assertEqual(cut.exists(), not expect)
        return out, cut

    def test_crop_and_only_one_shot(self):
        ff('-i', self.work / 'clay.mp4', '-vf', 'pad=352:204:10:8', self.d / 'bars.mp4')
        out, cut = self.apply('bars.mp4', 0)
        expected = cs.load_json(self.d / 'cut.json', '剪辑表')
        self.assertEqual(expected, self.cut)
        expected['shots'][1].update({'src': out.name, 'in': 0, 'picture': os.path.relpath((self.work / 'ref.jpg').resolve(), self.d.resolve())})
        self.assertEqual(cs.load_json(cut, '新剪辑表'), expected)
        frames = list(cs.decode(out))
        self.assertEqual(len(frames), 16)
        self.assertEqual(frames[0].shape, (180, 320, 3))
        self.assertEqual(cs.borders(dict(enumerate(frames))), [0] * 4)
        self.assertEqual(cs.read_rgb(self.work / 'sheet.jpg').shape[1], 5 * 360)
        self.assertEqual(cs.read_rgb(self.work / 'over.jpg').shape[:2], (3 * 180, 320))

    def test_short(self):
        ff('-i', self.work / 'clay.mp4', '-frames:v', '15', self.d / 'short.mp4')
        self.apply('short.mp4', 3)

    def test_excess_crop(self):
        ff('-i', self.work / 'clay.mp4', '-vf', 'pad=640:180:160:0', self.d / 'wide.mp4')
        self.apply('wide.mp4', 3)

    def test_mirror(self):
        ff('-i', self.work / 'clay.mp4', '-vf', 'hflip', self.d / 'flip.mp4')
        self.apply('flip.mp4', 3)

    def test_uncertain_and_off_center(self):
        blank = np.zeros((96, 160), np.float32)
        self.assertEqual(cs.match(blank, blank), '没法量')
        cv.rectangle(blank, (40, 15), (58, 70), 1, 2)
        other = np.roll(blank, 30, axis=1)
        self.assertEqual(cs.match(blank, other), '整体偏移')
        self.assertIn('偏离', cs.match(blank, other, [[.25, .16], [.35, .6], [.35, .73]]))

    def test_dark_blue_is_not_a_bar(self):
        frame = np.full((108, 192, 3), 75, np.uint8)
        frame[:, -32:] = (0, 10, 15)
        frame[:6] = frame[-6:] = 0
        self.assertEqual(cs.borders({0: frame}), [0, 6, 0, 6])

    def test_a_wall_fading_into_the_dark_is_not_a_bar(self):
        frame = np.repeat(np.linspace(90, 0, 192)[None, :, None], 108, axis=0).repeat(3, axis=2).astype(np.uint8)
        self.assertEqual(cs.borders({0: frame}), [0, 0, 0, 0])
        frame[:6] = frame[-7:] = 0
        self.assertEqual(cs.borders({0: frame}), [0, 6, 0, 7])
        self.assertEqual(cs.borders({0: np.rot90(frame).copy()}), [6, 0, 7, 0])

    def test_consensus(self):
        pairs = []
        for i in range(5):
            m = np.zeros((96, 160), np.float32)
            cv.rectangle(m, (15, 12), (65, 82), 1, 2)
            cv.circle(m, (40 + i * 10, 50), 15, 1, 2)
            pairs.append((m, m))
        self.assertIn('接近', cs.consensus(pairs))
        self.assertEqual(cs.consensus([(a, cv.flip(b, 1)) for a, b in pairs]), '左右反了')
        self.assertEqual(cs.consensus([(a, np.roll(b, 24, axis=1)) for a, b in pairs]), '整体偏移')

    def test_what_he_posed_is_looked_for_in_the_new_take(self):
        """他把右手抬到头边：新画面里抬了、只抬一半、没抬，各说各的。认人的程序换成照白模报点。"""
        work, size = self.d / 'posed', [320, 180]
        work.mkdir()
        scene = {'v': 1, 'fps': 24, 'frames': 48, 'size': size, 'camera': {'keys': [{'f': 0, 'at': [0, -4, 1], 'look': [0, 1, 1], 'lens': 30}]},
                 'people': {'guest': {'name': '客人', 'keys': [{'f': 0, 'at': [0, 1], 'rh': [.3, -.2, .9]}]}}}

        def at(z, his=()):
            scene['people']['guest']['keys'][0]['rh'] = [.3, -.2, z]
            cs.save(work / 'scene.json', {**scene, 'his': [{'path': 'guest.' + p, 'f': 30, 'v': {}} for p in his]})
            q = np.zeros((26, 3))
            for i, uv in cs.json.loads(cs.run('node', cs.CLAY, 'set', work / 'scene.json'))[0]['at'].items() if his else ():
                q[int(i)] = [uv[0] * size[0], uv[1] * size[1], .9]
            return q
        old, half, new = (at(z, ['rh']) for z in (.9, 1.2, 1.5))
        scene = cs.load_json(work / 'scene.json', '白模')
        self.assertIn('客人的右手抬到脸那么高', cs.run('node', cs.CLAY, 'set', work / 'scene.json'))

        def said(take, now=old):
            one = lambda q: lambda f: q
            with mock.patch.multiple(cs, session=lambda kind: kind, find=lambda net, image: [0], pose=lambda net, image, box: image.reshape(26, 3)), \
                    mock.patch.object(cs.cv, 'cvtColor', lambda image, code: image):
                return cs.followed(work, scene, one(take), one(now))[0]
        self.assertGreater(said(new)['done'], .95)
        self.assertTrue(.3 < said(half)['done'] < .6, said(half))
        self.assertLess(said(old)['done'], .05)
        self.assertEqual([r['name'] for r in cs.tell([said(old), said(new)])], ['客人的右手'])
        # 她整个人偏了一点，手照样到了；手被挡住就不下结论；他只动了一点也不下。
        self.assertGreater(said(new + [6, 3, 0])['done'], .95)
        hidden = new.copy()
        hidden[10, 2] = .1
        self.assertEqual((said(hidden)['done'], said(new, new + [0, 2, 0])['small']), (None, True))
        self.assertEqual(cs.tell([said(hidden)]), [])
        # 认人的模型没下成，这一步让开，不拦着重拍。
        with mock.patch.object(cs, 'session', side_effect=cs.CtvError('没下成')):
            self.assertEqual(cs.followed(work, scene, None, None), [])
        self.assertEqual([cs.when(m, 24, 48) for m in ({'f': 30}, {'f': 0}, {'f': 47}, {'f': 30, 'all': True})], ['第 1.3 秒', '开头', '结尾', '从头到尾'])

    def test_check_and_delivery(self):
        tl = self.d / 'timeline.json'
        cs.save(tl, {'fps': 24, 'frames': 24, 'shots': [{'id': 'a', 'start': 0, 'end': 8}, {'id': 'b', 'start': 8, 'end': 24}]})
        for name, start, tone, rc in [('old', 24, 330, 0), ('ok', 8, 330, 0), ('wrong', 7, 330, 1), ('audio', 8, 660, 1)]:
            movie = self.d / (name + '.mp4')
            ff('-f', 'lavfi', '-i', 'color=red:s=320x180:r=24:d=1', '-f', 'lavfi', '-i', f'sine=f={tone}:d=1',
               '-vf', f"drawbox=color=green:t=fill:enable='gte(n,{start})'", movie)
            args = ['check', self.work, '--old', self.d / 'old.mp4', '--new', movie, '--timeline', tl]
            self.assertEqual(cs.main(list(map(str, args))), rc)
        output = self.d / 'delivery.json'
        scene = self.d / 'scene.json'
        args = [self.d / 'ok.mp4', '--timeline', tl, '--label', 'v3', '--base', 'v2', '--checking',
                '--clay', f'b={scene}', '--clay-drop', 'a=照你的意思收起桌子', '-o', output]
        self.assertEqual(deliver.main(list(map(str, args))), 0)
        data = cs.load_json(output, '交片文件')
        self.assertEqual(data['clay'], {'b': str(scene)})
        self.assertEqual(data['clay_drop'], {'a': '照你的意思收起桌子'})

    def test_delivery_clay_only(self):
        movie, scene, note, output = (self.d / name for name in ('v3.mp4', 'scene.json', 'only.json', 'only_out.json'))
        movie.write_bytes(b'the file v3 went out with')
        cs.save(scene, {})
        answers = [{'note': 'n4', 'verdict': 'fixed', 'shots': ['b'], 'text': '搭好了，可以摆了'}]
        cs.save(note, {'answers': answers})
        args = [movie, '--film', 'demo', '--label', 'v3', '--clay-only', '--clay', f'b={scene}', '--note', note, '-o', output]
        run = lambda *more: deliver.main([str(x) for x in [*args, *more]])
        self.assertEqual(run(), 0)
        data = cs.load_json(output, '交片文件')
        self.assertTrue(data.pop('produced_by').startswith('deliver.py '))
        # 那一版的话、检查和故事都不能出现在这份文件里，Host 才不会去动。
        self.assertEqual(data, {'film': 'demo', 'label': 'v3', 'video': str(movie.resolve()), 'clay_only': True,
                                'clay': {'b': str(scene.resolve())}, 'answers': answers})
        output.unlink()
        timeline = self.d / 'only_timeline.json'
        cs.save(timeline, {'fps': 24, 'frames': 24, 'shots': [{'id': 'a', 'start': 0, 'end': 24}]})
        for more in (['--base', 'v2'], ['--cut-id', 'x1'], ['--clay-drop', 'b=不要了'], ['--timeline', timeline]):
            self.assertEqual(run(*more), 1)
        cs.save(note, {'say': '补了白模', 'answers': answers})
        self.assertEqual(run(), 1)
        cs.save(note, {'answers': [{'note': 'n4', 'verdict': 'fixed'}]})
        self.assertEqual(run(), 1)
        self.assertEqual(deliver.main([str(movie), '--label', 'v3', '--clay-only', '-o', str(output)]), 1)
        for more in (['--checking'], ['--gates-skipped', '片子没动']):
            with self.assertRaises(SystemExit):
                run(*more)
        with self.assertRaises(SystemExit):
            deliver.main([str(movie), '--label', 'v3', '--checking', '-o', str(output)])
        self.assertFalse(output.exists())

    def test_delivery_repeated_and_invalid(self):
        items = ['a=摆到窗边', 'b=换一张桌子']
        self.assertEqual(deliver.clay_items(items, {'a', 'b'}, True), {'a': '摆到窗边', 'b': '换一张桌子'})
        for bad in (['a=  '], ['c=别的镜头'], items * 2):
            with self.assertRaises(cs.CtvError):
                deliver.clay_items(bad, {'a', 'b'}, True)


if __name__ == '__main__':
    unittest.main()
