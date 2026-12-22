"""交片单和 Host 的交片校验钉在一起：模板 / deliver.py 产物都要能过 host/publish.js。"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "skill" / "scripts"
DELIVER = SCRIPTS / "deliver.py"
TEMPLATE = ROOT / "skill" / "templates" / "delivery_note.json"
HOST = ROOT / "host"

NODE_PUBLISH = r"""
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [hostDir, deliveryPath, workDir, filmId] = process.argv.slice(1)
const { createStore } = await import(pathToFileURL(join(hostDir, 'store.js')).href)
const { publishDelivery } = await import(pathToFileURL(join(hostDir, 'publish.js')).href)
const store = createStore({ root: join(workDir, 'store'), filmsRoot: join(workDir, 'films') })
const now = new Date().toISOString()
await store.createFilm({
  id: filmId, title: filmId, dir: '', session: null, state: 'active', created: now, updated: now,
})
const data = JSON.parse(await readFile(deliveryPath, 'utf8'))
const notes = [...new Map(
  (Array.isArray(data.answers) ? data.answers : []).map((answer) => [
    String(answer.note),
    {
      id: String(answer.note), film: filmId, version: String(data.label || ''),
      kind: 'frame', state: 'sent', comment: 'test note', created: now,
    },
  ]),
).values()]
await store.writeNotes(filmId, notes)
const result = await publishDelivery(store, filmId, deliveryPath)
const versions = await store.readVersions(filmId)
const storedNotes = await store.readNotes(filmId)
console.log(JSON.stringify({ result, versions, notes: storedNotes }))
"""


class DeliveryContractTest(unittest.TestCase):
    def setUp(self):
        if not shutil.which("node"):
            self.skipTest("机器上没有 node，跳过和 Host 的交片对齐校验")
        if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
            self.skipTest("机器上没有 ffmpeg/ffprobe，跳过和 Host 的交片对齐校验")
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.video = self.dir / "v04_share.mp4"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
             "color=c=black:s=64x36:r=24", "-frames:v", "24",
             "-pix_fmt", "yuv420p", "-c:v", "libx264", str(self.video)],
            check=True, capture_output=True, text=True,
        )
        self.preview_dark = self.dir / "preview-dark.jpg"
        self.preview_light = self.dir / "preview-light.jpg"
        for p in (self.preview_dark, self.preview_light):
            p.write_bytes(b"\xff\xd8\xff\xd9")
        ids = ["v2a", "v2b1", "v2b2", "v2b3", "t1", "t1b", "c11", "f_logo", "k1", "k2"]
        spans = [
            (0, 2), (2, 4), (4, 6), (6, 8), (8, 10),
            (10, 12), (12, 14), (14, 16), (16, 20), (20, 24),
        ]
        self.timeline = self.dir / "timeline.json"
        self.timeline.write_text(json.dumps({
            "fps": 24, "frames": 24, "size": [64, 36],
            "shots": [
                {"id": sid, "start": start, "end": end, "kind": "code", "motion": "info"}
                for sid, (start, end) in zip(ids, spans)
            ],
        }, ensure_ascii=False), encoding="utf-8")

    def run_deliver(self, note_path: Path, label: str, name: str, film: str = "demo") -> tuple[Path, dict]:
        out = self.dir / f"{name}-delivery.json"
        res = subprocess.run(
            [sys.executable, str(DELIVER), str(self.video), "--film", film,
             "--label", label, "--timeline", str(self.timeline),
             "--note", str(note_path), "--gates-skipped", "仅作示意", "-o", str(out)],
            capture_output=True, text=True,
        )
        self.assertEqual(res.returncode, 0, f"deliver.py 自己拒了：\n{res.stderr}\n{res.stdout}")
        self.assertTrue(out.is_file())
        return out, json.loads(out.read_text(encoding="utf-8"))

    def publish_via_host(self, delivery_path: Path, film_id: str) -> dict:
        work = self.dir / f"host-{film_id}"
        work.mkdir(parents=True, exist_ok=True)
        res = subprocess.run(
            ["node", "--input-type=module", "-e", NODE_PUBLISH, "--",
             str(HOST), str(delivery_path), str(work), film_id],
            capture_output=True, text=True,
        )
        self.assertEqual(res.returncode, 0, f"Host 校验脚本失败：\n{res.stderr}\n{res.stdout}")
        return json.loads(res.stdout.strip().splitlines()[-1])

    def assert_host_takes(self, delivery_path: Path, film_id: str) -> tuple[dict, dict]:
        got = self.publish_via_host(delivery_path, film_id)
        self.assertIsNone(got["result"].get("error"), got["result"])
        self.assertIs(got["result"].get("ok"), True, got["result"])
        self.assertTrue(got["versions"], "Host 没存下版本")
        return got, got["versions"][-1]

    def test_template_and_deliver_output_pass_host_rules(self):
        template = json.loads(TEMPLATE.read_text(encoding="utf-8"))
        self.assertLessEqual(len(template["decide"]), 3)
        for question in template["decide"]:
            self.assertIn("assume", question, f"模板问题 {question.get('id')} 没写 assume")
            self.assertIsInstance(question["assume"], int)
            self.assertNotIsInstance(question["assume"], bool)
            options = question["options"]
            self.assertGreaterEqual(len(options), 2)
            self.assertLessEqual(len(options), 4)
            self.assertLessEqual(question["assume"], len(options) - 1)
            for option in options:
                self.assertIsInstance(option, dict, "模板选项不能是纯文字")
                has_visual = (
                    bool(option.get("image")) or bool(option.get("video"))
                    or (bool(option.get("shot")) and bool(option.get("version")))
                )
                self.assertTrue(has_visual, f"模板选项 {option.get('label')!r} 没有画面")
        removed = [a for a in template["answers"] if a.get("verdict") == "shot_removed"]
        self.assertTrue(removed, "模板里应有一条 shot_removed 回话")
        self.assertNotIn("shots", removed[0], "shot_removed 不该带已删掉的镜头号")

        # 模板举例的镜头号换成这条测试片里有的
        text = TEMPLATE.read_text(encoding="utf-8")
        for example, real in (("s01", "v2a"), ("s02", "v2b1"), ("s03", "v2b2"), ("s04", "v2b3"), ("s05", "t1"), ("s01b", "t1b")):
            text = text.replace(f'"{example}"', f'"{real}"')
        materialized = json.loads(text)
        replacements = {
            "/绝对路径/preview-dark.jpg": str(self.preview_dark),
            "/绝对路径/preview-light.jpg": str(self.preview_light),
        }

        def replace_images(node):
            if isinstance(node, dict):
                return {k: replace_images(v) for k, v in node.items()}
            if isinstance(node, list):
                return [replace_images(v) for v in node]
            return replacements.get(node, node)

        materialized = replace_images(materialized)
        note_path = self.dir / "template_note.json"
        note_path.write_text(json.dumps(materialized, ensure_ascii=False), encoding="utf-8")
        out, delivery = self.run_deliver(note_path, "v04", "template")
        self.assertEqual(len(delivery["decide"]), len(template["decide"]))
        for question, original in zip(delivery["decide"], template["decide"]):
            self.assertEqual(question["assume"], original["assume"])
            self.assertEqual(len(question["options"]), len(original["options"]))

        got, version = self.assert_host_takes(out, "demo")
        self.assertEqual(version['gates'], delivery['gates'])
        self.assertEqual(version['open'][-1]['say'], '未验：仅作示意')
        self.assertEqual(got["result"]["answers"], len(template["answers"]))
        self.assertEqual(len(version["decide"]), len(delivery["decide"]))
        for question in version["decide"]:
            self.assertIsInstance(question["assume"], int)
            self.assertTrue(0 <= question["assume"] < len(question["options"]))
            for option in question["options"]:
                self.assertTrue(
                    option.get("hasImage") or option.get("hasVideo")
                    or (option.get("shot") and option.get("version")),
                    f"Host 存下的选项没画面：{option}",
                )
        removed_note = next(n for n in got["notes"] if n["id"] == removed[0]["note"])
        self.assertEqual(removed_note["answer"]["verdict"], "shot_removed")
        self.assertNotIn("shots", removed_note["answer"])

    def test_four_options_video_option_and_idea_at_survive_host(self):
        note = {
            "say": "试一版四个选项和两个视频选项",
            "changed": [],
            "open": [],
            "decide": [
                {
                    "id": "d1", "q": "四选一", "assume": 3, "blocking": True,
                    "options": [
                        {"label": "图", "image": str(self.preview_dark)},
                        {"label": "视频", "video": str(self.video)},
                        {"label": "镜头", "shot": "k1", "version": "v05"},
                        {"label": "镜头默认版", "shot": "k2"},
                    ],
                },
                {
                    "id": "d2", "q": "两段视频选哪个", "assume": 1,
                    "options": [
                        {"label": "A", "video": str(self.video)},
                        {"label": "B", "video": str(self.video)},
                    ],
                },
                {
                    "id": "idea-1", "q": "试试这个角度", "kind": "idea",
                    "at": {"shot": "v2a", "frame": 1},
                    "options": [
                        {"label": "现在这样", "image": str(self.preview_light)},
                        {"label": "导演想这样", "video": str(self.video)},
                    ],
                },
            ],
            "answers": [],
        }
        note_path = self.dir / "custom_note.json"
        note_path.write_text(json.dumps(note, ensure_ascii=False), encoding="utf-8")
        out, delivery = self.run_deliver(note_path, "v05", "custom", film="demo2")
        first = delivery["decide"][0]
        self.assertEqual(len(first["options"]), 4)
        self.assertEqual(first["options"][1]["video"], str(self.video.resolve()))
        self.assertEqual(first["options"][3]["shot"], "k2")
        self.assertEqual(first["options"][3]["version"], "v05")
        self.assertEqual(delivery["decide"][2]["kind"], "idea")
        self.assertEqual(delivery["decide"][2]["at"], {"shot": "v2a", "frame": 1})

        got, version = self.assert_host_takes(out, "demo2")
        self.assertEqual(len(version["decide"]), 3)
        q1 = version["decide"][0]
        self.assertEqual(q1["assume"], 3)
        self.assertIs(q1["blocking"], True)
        self.assertEqual(len(q1["options"]), 4)
        self.assertTrue(q1["options"][0]["hasImage"])
        self.assertTrue(q1["options"][1]["hasVideo"])
        self.assertTrue(q1["options"][1]["video"].startswith("decide/v05/"))
        self.assertEqual(q1["options"][2]["shot"], "k1")
        self.assertEqual(q1["options"][3]["shot"], "k2")
        self.assertEqual(q1["options"][3]["version"], "v05")
        q2 = version["decide"][1]
        self.assertEqual([o.get("hasVideo") for o in q2["options"]], [True, True])
        q3 = version["decide"][2]
        self.assertEqual(q3["kind"], "idea")
        self.assertEqual(q3["at"], {"shot": "v2a", "frame": 1})
        self.assertEqual([o["label"] for o in q3["options"]], ["现在这样", "导演想这样"])
        self.assertEqual(got["result"]["answers"], 0)


if __name__ == "__main__":
    unittest.main()
