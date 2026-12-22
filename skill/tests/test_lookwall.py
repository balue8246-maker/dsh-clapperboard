"""lookwall.py + taste/looks.json 的离线验收（不调用任何生成）。"""
from __future__ import annotations

import io
import itertools
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import lookwall  # noqa: E402

SCENE = "一个戴红帽子的女孩抱着橙色的球坐在沙地上，身后是巨大的管道"


def run_cli(args: list[str]):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            rc = lookwall.main(args)
        except SystemExit as e:
            rc = e.code if isinstance(e.code, int) else 1
    return rc, out.getvalue(), err.getvalue()


class LooksTableTest(unittest.TestCase):
    def test_table_size_and_shape(self):
        looks = lookwall.load_looks()
        self.assertTrue(12 <= len(looks) <= 16, len(looks))
        ids = [d["id"] for d in looks]
        self.assertEqual(len(ids), len(set(ids)))
        for d in looks:
            self.assertTrue(2 <= len(d["name"]) <= 4, f"{d['id']} 的名字不是 2–4 字：{d['name']}")
            self.assertTrue(d["prompt"].strip())
            self.assertTrue(len(d["axes"]) >= 3)
            for k, v in d["axes"].items():
                self.assertIsInstance(float(v), float)
                self.assertTrue(0.0 <= float(v) <= 1.0, (d["id"], k, v))
        # 题目点到的几类样子都要在
        names = {d["name"] for d in looks}
        for need in ("实拍感", "手绘平涂", "厚涂", "三维卡通", "定格黏土", "纯图形", "线稿", "像素", "水彩", "胶片感"):
            self.assertIn(need, names)
        # near 要用到的方向都在
        keys = set(looks[0]["axes"])
        for axis in ("line", "warmth", "volume"):
            self.assertIn(axis, keys)


class LookwallFarTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def test_far_scene_verbatim_and_far_apart(self):
        rc, out, err = run_cli(["--scene", SCENE, "--round", "far", "--n", "6", "--out-dir", str(self.dir)])
        self.assertEqual(rc, 0, err)
        jobs = json.loads((self.dir / "far_jobs.json").read_text(encoding="utf-8"))
        manifest = json.loads((self.dir / "far_manifest.json").read_text(encoding="utf-8"))
        tasks = manifest["tasks"]
        self.assertEqual(len(tasks), 6)
        job_entries = {k: v for k, v in jobs.items() if not k.startswith("_")}
        self.assertEqual(len(job_entries), 6)
        self.assertEqual(set(job_entries), {t["task"] for t in tasks})

        # 画面那句在每个任务里逐字相同
        prompts = []
        for t in tasks:
            self.assertIn(t["task"], job_entries)
            job = job_entries[t["task"]]
            self.assertEqual(job["kind"], "img.gen")
            self.assertEqual(job["prompt"], t["prompt"])
            self.assertTrue(t["prompt"].startswith(SCENE), t["prompt"])
            prompts.append(t["prompt"])
            self.assertTrue(2 <= len(t["name"]) <= 4, t["name"])
            self.assertTrue(t["note"])
        self.assertEqual(len(set(prompts)), 6)

        # 选出来的样子两两不同，且相互距离不小于表里的中位数
        looks = lookwall.load_looks()
        by = lookwall.by_id(looks)
        chosen = [by[t["look_id"]] for t in tasks]
        self.assertEqual(len({d["id"] for d in chosen}), 6)
        self.assertEqual(len({d["prompt"] for d in chosen}), 6)
        med = lookwall.median_pair_distance(looks)
        pair_ds = [lookwall.distance(a, b) for a, b in itertools.combinations(chosen, 2)]
        self.assertGreaterEqual(min(pair_ds) + 1e-9, med,
                                f"far 两两最小距离 {min(pair_ds):.4f} < 中位数 {med:.4f}")
        # 每个任务的样子那句都在提示词里
        for t, d in zip(tasks, chosen):
            self.assertIn(d["prompt"], t["prompt"])


class LookwallNearTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def test_near_only_one_direction(self):
        pick = "flat_toon"
        rc, out, err = run_cli(["--scene", SCENE, "--round", "near", "--pick", pick, "--n", "4",
                                "--out-dir", str(self.dir)])
        self.assertEqual(rc, 0, err)
        jobs = json.loads((self.dir / "near_jobs.json").read_text(encoding="utf-8"))
        manifest = json.loads((self.dir / "near_manifest.json").read_text(encoding="utf-8"))
        tasks = manifest["tasks"]
        self.assertEqual(len(tasks), 4)
        base = lookwall.by_id(lookwall.load_looks())[pick]
        job_entries = {k: v for k, v in jobs.items() if not k.startswith("_")}
        base_full_prompt = None
        for t in tasks:
            self.assertEqual(job_entries[t["task"]]["prompt"], t["prompt"])
            self.assertIn(SCENE, t["prompt"])
            self.assertTrue(2 <= len(t["name"]) <= 4, t["name"])
            self.assertIn("只变一样", t["note"])
            # 沿一条轴挪一步：恰好一个坐标和选中的样子不同，其余逐字相同
            diffs = {k: float(t["axes"][k]) - float(base["axes"][k])
                     for k in base["axes"] if abs(float(t["axes"][k]) - float(base["axes"][k])) > 1e-9}
            self.assertEqual(len(diffs), 1, (t["task"], diffs))
            axis, delta = next(iter(diffs.items()))
            self.assertEqual(axis, t["axis"])
            self.assertAlmostEqual(abs(delta), lookwall.NEAR_STEP, places=6)
            # 提示词 = 选中样子的提示词 + 只加这一轴的一句
            bp = lookwall._join_scene(SCENE, base["prompt"])
            if base_full_prompt is None:
                base_full_prompt = bp
            self.assertEqual(t["base_prompt"], bp)
            self.assertEqual(bp, base_full_prompt)
            self.assertTrue(t["prompt"].startswith(bp + "，"))
            self.assertEqual(t["prompt"].replace("，" + t["modifier"], ""), bp)
            self.assertEqual(t["modifier"], lookwall.NEAR_MODS[axis]["+" if delta > 0 else "-"][1])


class LookwallBetweenTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def _check(self, steps: int):
        id1, id2 = "photo", "watercolor"
        rc, out, err = run_cli(["--scene", SCENE, "--between", id1, id2, "--steps", str(steps),
                                "--out-dir", str(self.dir)])
        self.assertEqual(rc, 0, err)
        jobs = json.loads((self.dir / "between_jobs.json").read_text(encoding="utf-8"))
        manifest = json.loads((self.dir / "between_manifest.json").read_text(encoding="utf-8"))
        tasks = manifest["tasks"]
        self.assertEqual(len(tasks), steps)
        looks = lookwall.by_id(lookwall.load_looks())
        a, b = looks[id1], looks[id2]
        ts = [t["t"] for t in tasks]
        self.assertEqual(ts, sorted(ts))
        self.assertTrue(all(0.0 < t < 1.0 for t in ts))
        self.assertEqual(len(set(ts)), steps)
        from_d = [t["distance_from"] for t in tasks]
        to_d = [t["distance_to"] for t in tasks]
        self.assertEqual(from_d, sorted(from_d))
        self.assertEqual(len(set(from_d)), steps)
        self.assertEqual(to_d, sorted(to_d, reverse=True))
        self.assertEqual(len(set(to_d)), steps)
        prev_axes = None
        for i, t in enumerate(tasks):
            self.assertEqual(jobs[t["task"]]["prompt"], t["prompt"])
            self.assertTrue(t["prompt"].startswith(SCENE))
            self.assertTrue(2 <= len(t["name"]) <= 4, t["name"])
            self.assertTrue(t["note"])
            # 坐标沿 A→B 线性单调
            for k, va in a["axes"].items():
                vb = b["axes"][k]
                expect = float(va) + ts[i] * (float(vb) - float(va))
                self.assertAlmostEqual(float(t["axes"][k]), expect, places=3)
                if prev_axes is not None:
                    # 每一步离 A 更远、离 B 更近（距离单调）
                    pass
            if prev_axes is not None:
                self.assertGreater(lookwall.distance(a, {"axes": t["axes"]}),
                                   lookwall.distance(a, {"axes": prev_axes}))
                self.assertLess(lookwall.distance(b, {"axes": t["axes"]}),
                                lookwall.distance(b, {"axes": prev_axes}))
            prev_axes = t["axes"]
        self.assertEqual(len({t["prompt"] for t in tasks}), steps)

    def test_between_three_steps(self):
        self._check(3)

    def test_between_two_steps(self):
        self._check(2)


if __name__ == "__main__":
    unittest.main()
