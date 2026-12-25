#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy"]
# ///
"""deliver.py — 把这一版的成片、镜头表、检查门输出和导演写的交片单合成一份交片文件，交给 clapperboard_publish。

用法：
  deliver.py <成片> --film <id> --label <版本号> --timeline <镜头表> [--cut <剪辑表>] [--cut-id <拼接单id>]
             (--gates <门禁输出目录> [--gates-note <失败说明>] | --gates-skipped <原因> | --checking)
             [--note <delivery_note.json>] [--base <版本号>]
             [--clay 镜号=场景文件] [--clay-drop 镜号=原因]
             [--kind sample|guide] -o <交片文件>
  deliver.py <那一版的成片> --film <id> --label <那一版> --clay-only --clay 镜号=场景文件 [--note <只有 answers>] -o <交片文件>

做什么：
  - 导演只写 delivery_note.json：{say, changed, open, decide, answers}；
    其余字段（film、label、base、kind、video、timeline、cut、cutId、gates、produced_by）由本脚本填。
  - changed / open 每项可以是字符串或 {shots: [镜头号], say}；旧写法照收，交片文件统一写成新样子。
    decide 每题 2–4 个选项（kind:'idea' 固定 2 个），每题写 assume（建议的选项下标），
    每个选项必须有画面：image（本机图片路径）、video（本机视频路径），或 shot+version（某一镜）。
    image / video 写进交片文件时补成绝对路径，交片时由 Host 拷进面板存储。
  - 门禁只读输出，不转述：--gates 目录下每个 *.txt 一项，按文件名排序；取文件里最后一行含「结果：」的行。
    FAIL 或不通过 → ok=false，须用 --gates-note 说明；不适用、未验、没读到结果 → ok=null。失败说明和跳过原因也记进 open：
    整份检查在 open 里只占一句，不带门的名字；不适用的不写进 open，用户看不到，也不算没过；--gates-note 是给没做过视频的人看的白话（references/speak.md）。
  - --checking：先给他看、检查还没做完的一版（references/first-cut.md）。交片文件写 checking=true，板子在灯里加一句
    「我还在检查」；检查做完后用同一个版本号、同一个成片带 --gates 再交一次（或交了下一版），标记和那句话就去掉。
  - --clay-only：给已经交过的一版补白模，片子没动。只写白模和 answers（他要白模的那条意见用它回），
    那一版原来的话、改了什么、提醒、检查结果和他改的故事都不动；不用 --timeline。
  - 剪辑表（板子上「直接改字」读的是它每镜登记的 texts，不交剪辑表这一版就没有可点的字）：
    给了 --cut 就要读得出来（JSON 对象、有 shots、镜头号和镜头表对得上），读不出就报错；
    没给 --cut 时用镜头表里 assemble.py 记的 cut 字段（和 check.py 同一个找法），那份找不到只提示、不交。
  - 写文件前先自核，不过就不写文件、退出码 1，并在错误里写明怎么改：
    成片和镜头表读得到；成片帧数（ffprobe）和镜头表 frames 差不超过 1；
    镜头表的 caption（可省）不超过 20 字；changed / open 的镜头号都在镜头表里；选项的预览图读得到；
    decide 不超过 3 个、每题 options 2–4 个；每题有 assume，每个选项有且只有一种画面；
    answers[].verdict 只能是 fixed / not_fixed / shot_removed，fixed 要带 shots，
    写了的 shots 都要是镜头表里的镜头号。
  - 路径一律写成绝对路径。成功时最后一行打印：
    交片文件：<路径>；门禁 N 项：过 A，没过 B，未判定 C（有整项不适用的再加一句「，不适用 D」）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from _media import CtvError, packet_times, probe, vstream  # noqa: E402

VERDICTS = ("fixed", "not_fixed", "shot_removed")
MAX_CAPTION_CHARS = 20
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v", ".mkv"}


def package_version() -> str:
    """技能所在插件包的版本（技能目录上一级的 package.json）；单独拷出来用时读不到，写 unknown。"""
    try:
        return str(json.loads((HERE.parent.parent / "package.json").read_text(encoding="utf-8"))["version"])
    except (OSError, ValueError, KeyError):
        return "unknown"


def abs_path(p: str) -> Path:
    return Path(p).expanduser().resolve()


def read_note(path: Path) -> dict:
    if not path.is_file():
        raise CtvError(f"读不到交片单 {path}：文件不存在。先照 skill/templates/delivery_note.json 写一份 "
                       f"delivery_note.json，再用 --note 传入")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError) as e:
        raise CtvError(f"读不了交片单 {path}：{e}。检查文件权限和编码（UTF-8）")
    except json.JSONDecodeError as e:
        raise CtvError(f"读不了交片单 {path}：不是合法的 JSON（第 {e.lineno} 行：{e.msg}）。"
                       f"照 skill/templates/delivery_note.json 修好再跑")
    if not isinstance(data, dict):
        raise CtvError(f"交片单 {path} 应该是一个 JSON 对象（{{say, changed, open, decide, answers}}）："
                       f"照 skill/templates/delivery_note.json 改")
    return data


def read_timeline(path: Path) -> dict:
    if not path.is_file():
        raise CtvError(f"读不到镜头表 {path}：文件不存在。检查 --timeline 是否指向这一版 assemble.py 生成的 "
                       f"timeline.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError) as e:
        raise CtvError(f"读不了镜头表 {path}：{e}。检查文件权限和编码（UTF-8）")
    except json.JSONDecodeError as e:
        raise CtvError(f"读不了镜头表 {path}：不是合法的 JSON（第 {e.lineno} 行：{e.msg}）。"
                       f"用这一版 assemble.py 生成的 timeline.json")
    if not isinstance(data, dict):
        raise CtvError(f"镜头表 {path} 应该是一个 JSON 对象：用这一版 assemble.py 生成的 timeline.json")
    if not isinstance(data.get("frames"), (int, float)) or isinstance(data.get("frames"), bool):
        raise CtvError(f"镜头表 {path} 里没有 frames（或不是数字）：用这一版 assemble.py 生成的 timeline.json")
    shots = data.get("shots")
    if not isinstance(shots, list):
        raise CtvError(f"镜头表 {path} 里没有 shots 列表：用这一版 assemble.py 生成的 timeline.json")
    for s in shots:
        if not isinstance(s, dict) or "id" not in s:
            raise CtvError(f"镜头表 {path} 里有镜头没写 id：用这一版 assemble.py 生成的 timeline.json")
        caption = s.get("caption")
        if caption is not None:
            if not isinstance(caption, str):
                raise CtvError(f"镜头表 {path} 里镜头 {s['id']} 的 caption 不是字符串：写这一镜观众看到或听到的那句话再跑")
            if len(caption.strip()) > MAX_CAPTION_CHARS:
                raise CtvError(f"镜头表 {path} 里镜头 {s['id']} 的 caption 有 {len(caption.strip())} 字，"
                               f"超过 {MAX_CAPTION_CHARS} 字：压到 {MAX_CAPTION_CHARS} 字以内的一句人话再跑")
    return data


def ffprobe_frame_count(path: Path) -> int:
    info = probe(path)
    if vstream(info) is None:
        raise CtvError(f"{path} 里没有视频流。")
    return len(packet_times(path))


def resolve_cut(cut_arg: str | None, timeline: dict, timeline_path: Path) -> tuple[Path | None, bool]:
    """这一版的剪辑表：--cut 优先，没给就用镜头表的 cut 字段（assemble.py 写的）。读得出来才交。"""
    if cut_arg:
        path, where = abs_path(cut_arg), "--cut"
    else:
        rec = timeline.get("cut")
        if not isinstance(rec, str) or not rec.strip():
            return None, False
        p = Path(rec).expanduser()
        path = (p if p.is_absolute() else timeline_path.parent / p).resolve()
        where = f"镜头表 {timeline_path} 的 cut 字段"
        if not path.exists():
            print(f"提示：{where}写的剪辑表 {path} 找不到，这一版交上去板子上的字点不了；"
                   f"剪辑表挪了地方就用 --cut 指给它", file=sys.stderr)
            return None, False
    fix = "--cut 指向这一版 assemble.py 合成用的剪辑表（cuts/cut_vNN.json；板子上的程序字从它每镜的 texts 读）"
    if not path.is_file():
        raise CtvError(f"读不到剪辑表 {path}（{where}）：文件不存在。{fix}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError) as e:
        raise CtvError(f"读不了剪辑表 {path}（{where}）：{e}。检查文件权限和编码（UTF-8）")
    except json.JSONDecodeError as e:
        raise CtvError(f"读不了剪辑表 {path}（{where}）：不是合法的 JSON（第 {e.lineno} 行：{e.msg}）。修好再跑")
    shots = data.get("shots") if isinstance(data, dict) else None
    if not isinstance(shots, list) or not shots:
        raise CtvError(f"剪辑表 {path}（{where}）里没有 shots 列表：{fix}")
    cut_ids = {str(s.get("id")) for s in shots if isinstance(s, dict) and s.get("id") is not None}
    tl_ids = [str(s["id"]) for s in timeline["shots"]]
    if tl_ids and not cut_ids.intersection(tl_ids):
        raise CtvError(f"剪辑表 {path}（{where}）的镜头号 {sorted(cut_ids)} 和镜头表 {tl_ids} 一个都对不上："
                       f"不是这一版的剪辑表。{fix}")
    # UI films declare their format; mixed films can also use uiframe on a single shot.
    for shot in shots:
        if not isinstance(shot, dict):
            continue
        if shot.get('ui') is True and shot.get('title_rect'):
            return path, True
        src = shot.get('src')
        if isinstance(src, str) and src:
            try:
                if (path.parent / Path(src).expanduser() / 'uiframe.json').is_file():
                    return path, True
            except (OSError, ValueError, RuntimeError):
                pass  # The source material need not still be online at delivery.
    return path, data.get('kind') == 'ui'


def video_frames(path: Path) -> int:
    if not path.exists():
        raise CtvError(f"读不到成片 {path}：文件不存在。检查成片路径，传给这个脚本的是给人看的压缩成片 mp4")
    if not path.is_file():
        raise CtvError(f"读不到成片 {path}：这不是一个文件。传 mp4 文件本身，不要传目录")
    try:
        return ffprobe_frame_count(path)
    except CtvError as e:
        raise CtvError(f"读不到成片 {path}：{e}。确认它是完整的 mp4 成片，换一条成片或重新导出")


SKIP_WORDS = ("不适用", "跳过", "SKIP", "N/A")
# --checking：先交到板上、检查接着做的那一版。板子那头收到 checking=true 会自己在灯里加一句「我还在检查」，
# 同一版带 --gates 重交、或者下一版交上去之后，那句话和标记都由板子拿掉（这里不往 open 里写）。
CHECKING_LINE = "还在检查"


def read_gates(gates_dir: Path) -> list[dict]:
    if not gates_dir.exists():
        raise CtvError(f"找不到门禁输出目录 {gates_dir}：用 --gates 指向门禁脚本输出（*.txt）所在的目录，"
                       f"未验用 --gates-skipped 说明原因")
    if not gates_dir.is_dir():
        raise CtvError(f"--gates {gates_dir} 不是目录：指向放门禁输出 *.txt 的目录")
    out = []
    for p in sorted(gates_dir.glob("*.txt"), key=lambda x: x.name):
        if not p.is_file():
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            raise CtvError(f"读不了门禁输出 {p}：{e}。检查文件权限")
        last = None
        for line in text.splitlines():
            if "结果：" in line:
                last = line.strip()
        name = p.name[:-4]
        if last is None:
            out.append({"name": name, "ok": None, "line": "没读到结果"})
        elif any(word in last for word in ("FAIL", "不通过", "未通过", "没通过")):
            out.append({"name": name, "ok": False, "line": last})
        elif "未验" in last or any(word in last for word in SKIP_WORDS):
            out.append({"name": name, "ok": None, "line": last})
        elif "PASS" in last or "通过" in last:
            out.append({"name": name, "ok": True, "line": last})
        else:
            out.append({"name": name, "ok": None, "line": last})
    return out


def check_item_list(raw, field: str, shot_ids: list[str]) -> list[dict]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise CtvError(f"交片单的 {field} 应该是数组（没有就写 []）：照 skill/templates/delivery_note.json 改")
    out = []
    for i, item in enumerate(raw, 1):
        if isinstance(item, str):
            out.append({"shots": [], "say": item})
            continue
        if isinstance(item, dict):
            shots = item.get("shots", [])
            if not isinstance(shots, list) or any(not isinstance(s, str) for s in shots):
                raise CtvError(f"交片单 {field} 第 {i} 项的 shots 要是镜头号数组（例如 [\"k2\"]）：照模板改")
            for shot in shots:
                if shot not in shot_ids:
                    raise CtvError(f"交片单 {field} 第 {i} 项的 shots 里写着 {shot!r}，这一版镜头表里没有这个镜头号："
                                   f"改成镜头表里的号")
            say = item.get("say", "")
            if not isinstance(say, str):
                raise CtvError(f"交片单 {field} 第 {i} 项的 say 要是字符串：照模板改")
            out.append({"shots": shots, "say": say})
            continue
        raise CtvError(f"交片单 {field} 第 {i} 项要是字符串或 {{shots, say}}：照模板改")
    return out


def question_tag(qid, q) -> str:
    text = q.strip() if isinstance(q, str) else ""
    return f"问题 {qid}「{text}」" if text else f"问题 {qid}"


def check_decide(note: dict, shot_ids: list[str], label: str | None) -> list[dict]:
    decide = note.get("decide", [])
    if not isinstance(decide, list):
        raise CtvError("交片单的 decide 应该是数组（没有要人定的就写 []）：照 skill/templates/delivery_note.json 改")
    raw_ideas = [d for d in decide if isinstance(d, dict) and d.get("kind") == "idea"]
    if len(raw_ideas) > 3:
        raise CtvError("这一版已经有三个主意了，挑最要紧的；要换就先用 withdraw 撤掉一个")
    if len(decide) > 3:
        raise CtvError(f"decide 有 {len(decide)} 个，一版最多 3 个：删到 3 个以内（只留最想让人拍板的），改完再跑")
    out = []
    for i, d in enumerate(decide, 1):
        if not isinstance(d, dict):
            raise CtvError(f"decide 第 {i} 个不是对象：照 skill/templates/delivery_note.json 改")
        qid = d.get("id", f"d{i}")
        tag = question_tag(qid, d.get("q"))
        raw_kind = d.get("kind")
        kind = "ask"
        if raw_kind is not None and raw_kind != "":
            if raw_kind not in ("ask", "idea"):
                raise CtvError(f"{tag} 的 kind 只能是 \"ask\" 或 \"idea\"，改好再交。")
            kind = raw_kind
        options = d.get("options", [])
        if options is not None and not isinstance(options, list):
            raise CtvError(f"{tag} 的 options 应该是数组：照 skill/templates/delivery_note.json 改")
        options = options or []
        if kind == "idea" and not options and isinstance(d.get("proposed"), str) and d.get("proposed"):
            proposed = d["proposed"]
            proposed_option = {"label": "导演想这样", "video": proposed} \
                if Path(proposed).suffix.lower() in VIDEO_EXTS else {"label": "导演想这样", "image": proposed}
            now_option = {"label": "现在这样"}
            if isinstance(d.get("now"), str) and d.get("now"):
                now_option["image"] = d["now"]
            options = [now_option, proposed_option]
        if kind == "idea":
            if len(options) != 2:
                raise CtvError(f"{tag} 是主意，固定两个选项（0 现在这样、1 导演想这样），"
                               f"这份有 {len(options)} 个，改成 2 个再交。")
        elif len(options) < 2 or len(options) > 4:
            if len(options) < 2:
                raise CtvError(f"{tag} 只有 {len(options)} 个选项：每个问题要有 2 到 4 个选项，"
                               f"至少补到 2 个再交（每个选项都要有画面）。")
            raise CtvError(f"{tag} 有 {len(options)} 个选项：每个问题最多 4 个选项，删到 4 个以内再交。")
        has_at = kind == "idea" and (
            d.get("at") is not None
            or (d.get("shot") is not None and d.get("shot") != "")
            or (d.get("frame") is not None and d.get("frame") != "")
        )
        norm_options = []
        for n, opt in enumerate(options, 1):
            if isinstance(opt, str):
                opt = {"label": ""} if kind == "idea" else {"label": opt}
            if not isinstance(opt, dict):
                raise CtvError(f"{tag} 第 {n} 个选项要是 {{label, shot?, version?, image?, video?}} 对象："
                               f"每个选项都要有画面，照 skill/templates/delivery_note.json 改")
            opt_label = opt.get("label")
            if kind != "idea":
                if not isinstance(opt_label, str) or not opt_label.strip():
                    raise CtvError(f"{tag} 第 {n} 个选项没写 label："
                                   f"改成 {{label, shot?, version?, image?, video?}} 再跑")
            else:
                if opt_label is not None and not isinstance(opt_label, str):
                    raise CtvError(f"{tag} 第 {n} 个选项的 label 要是字符串：改好再跑")
                opt_label = opt_label if isinstance(opt_label, str) else ""
            opt_tag = f"{tag} 第 {n} 个选项" + (f"「{opt_label}」" if opt_label else "")
            item = {"label": opt_label}
            if opt.get("shot") is not None and opt.get("shot") != "":
                if not isinstance(opt["shot"], str):
                    raise CtvError(f"{opt_tag} 的 shot 要是镜头号字符串：改好再跑")
                item["shot"] = opt["shot"]
            if opt.get("version") is not None and opt.get("version") != "":
                if not isinstance(opt["version"], str):
                    raise CtvError(f"{opt_tag} 的 version 要是版本号字符串：改好再跑")
                item["version"] = opt["version"]
            if item.get("shot") and not item.get("version") and label:
                item["version"] = label
            image = opt.get("image")
            video = opt.get("video")
            if image is not None and image != "" and not isinstance(image, str):
                raise CtvError(f"{opt_tag} 的 image 要是本机路径字符串：改好再跑")
            if video is not None and video != "" and not isinstance(video, str):
                raise CtvError(f"{opt_tag} 的 video 要是本机路径字符串：改好再跑")
            sources = []
            if image is not None and image != "":
                sources.append("image")
            if video is not None and video != "":
                sources.append("video")
            if item.get("shot"):
                sources.append("shot")
            if len(sources) > 1:
                raise CtvError(f"{opt_tag} 给了不止一种画面（{'、'.join(sources)}）："
                               f"每个选项只给 image（图）、video（视频）或 shot+version（某一镜）其中一种，改好再交。")
            if not sources:
                if kind == "idea" and n == 1 and has_at:
                    pass
                elif kind == "idea" and n == 1:
                    raise CtvError(f"{opt_tag} 没有画面，也没写 at（落在哪一镜哪一帧）："
                                   f"给现在这样的图，或写 at 让 Host 用那一帧的截图补上。")
                else:
                    raise CtvError(f"{opt_tag} 没有画面：每个选项都要有画面，给 image（本机图片路径）、"
                                   f"video（本机视频路径），或 shot+version 指一镜，补上再交。")
            if image is not None and image != "":
                img = abs_path(image)
                if not img.is_file():
                    raise CtvError(f"{opt_tag} 的图读不到：{image}（{img}）：检查图片路径和权限再跑")
                item["image"] = str(img)
            if video is not None and video != "":
                vid = abs_path(video)
                if not vid.is_file():
                    raise CtvError(f"{opt_tag} 的视频读不到：{video}（{vid}）：检查视频路径和权限再跑")
                item["video"] = str(vid)
            if item.get("shot") and label and item.get("version") == label and item["shot"] not in shot_ids:
                raise CtvError(f"{opt_tag} 指向镜头 {item['shot']!r}（版本 {label}），这一版镜头表里没有这个镜头号："
                               f"改成镜头表里的号，或给 image / video。")
            norm_options.append(item)
        entry = dict(d)
        entry["options"] = norm_options
        if kind == "ask":
            assume = d.get("assume")
            if isinstance(assume, bool) or not isinstance(assume, int):
                raise CtvError(f"{tag} 没写 assume（你的建议是第几个选项，从 0 起）："
                               f"加上 assume: 0 到 {len(norm_options) - 1} 的整数，指向你建议的那个选项再交。")
            if assume < 0 or assume >= len(norm_options):
                raise CtvError(f"{tag} 的 assume={assume} 不在选项范围内（0 到 {len(norm_options) - 1}）："
                               f"改成你建议的那个选项下标再交。")
            entry["assume"] = assume
            if "blocking" in d:
                if not isinstance(d["blocking"], bool):
                    raise CtvError(f"{tag} 的 blocking 要写 true 或 false（不写 = false，不挡流程），改好再交。")
                entry["blocking"] = d["blocking"]
        out.append(entry)
    return out


def check_note(note: dict, timeline: dict, label: str | None = None) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    decide = note.get("decide", [])
    answers = note.get("answers", [])
    shot_ids = [s["id"] for s in timeline["shots"]]
    changed = check_item_list(note.get("changed", []), "changed", shot_ids)
    open_items = check_item_list(note.get("open", []), "open", shot_ids)
    decide = check_decide(note, shot_ids, label)

    return changed, open_items, decide, check_answers(answers, shot_ids)


def check_answers(answers, shot_ids):
    if not isinstance(answers, list):
        raise CtvError("交片单的 answers 应该是数组（没有回话就写 []）：照 skill/templates/delivery_note.json 改")
    example = (shot_ids or ["k2"])[0]
    for ans in answers:
        note_id = ans.get("note", "?") if isinstance(ans, dict) else "?"
        verdict = ans.get("verdict") if isinstance(ans, dict) else None
        if verdict not in VERDICTS:
            raise CtvError(f"answers 里回话 {note_id} 的 verdict 写的是 {verdict!r}：只能是 fixed（改了）、"
                           f"not_fixed（没改）、shot_removed（这一镜删了）三种之一，改成其中一种再跑")
        raw_shots = ans.get("shots") if isinstance(ans, dict) else None
        shots = None
        if raw_shots is not None:
            if not isinstance(raw_shots, list):
                raise CtvError(f"answers 里回话 {note_id} 的 shots 要是镜头号数组（例如 [\"{example}\"]），改好再跑")
            shots = [str(shot) for shot in raw_shots]
            for shot in shots:
                if shot_ids is not None and shot not in shot_ids:
                    raise CtvError(f"answers 里回话 {note_id} 的 shots 里写着 {shot!r}，这一版镜头表里没有这个"
                                   f"镜头号：改成镜头表里的号（例如 {example}），或这一镜删了写 shot_removed")
        if verdict == "fixed" and not shots:
            raise CtvError(f"answers 里回话 {note_id} 是 fixed，却没写 shots：写明改在这版哪几镜"
                           f"（例如 [\"{example}\"]）；这一镜删了写 shot_removed，没改写 not_fixed")
    return answers


def clay_items(items, shots, drop=False):
    flag = '--clay-drop' if drop else '--clay'
    result = {}
    for item in items:
        key, _, value = item.partition('=')
        key, value = key.strip(), value.strip()
        if not key or not value:
            raise CtvError(f"{flag} 写成 镜号={'原因' if drop else '场景文件'}。")
        if shots is not None and key not in shots or key in result:
            raise CtvError(f"{flag} 的镜号 {key} 不在镜头表里或重复了。")
        if not drop:
            value = str(abs_path(value))
            if not Path(value).is_file():
                raise CtvError(f"找不到 {key} 的白模 {value}。")
        result[key] = value
    return result


def write_delivery(out_path: Path, delivery: dict) -> None:
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = out_path.with_name(out_path.name + ".tmp")
        tmp.write_text(json.dumps(delivery, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(out_path)
    except OSError as e:
        raise CtvError(f"写不了交片文件 {out_path}：{e}。检查 -o 的目录和写权限")


def build_clay_only(a) -> tuple[Path, dict]:
    """给已经交过的一版补白模。别的一个字都不写进去，Host 就不会动那一版的话、检查和他改的故事。"""
    extra = [flag for flag, value in (("--clay-drop", a.clay_drop), ("--cut", a.cut), ("--cut-id", a.cut_id),
                                      ("--base", a.base), ("--kind", a.kind), ("--gates-note", a.gates_note)) if value]
    if extra:
        raise CtvError(f"--clay-only 只补白模，片子没动，不和 {'、'.join(extra)} 一起用；片子改了就照常交新的一版")
    video_path, out_path = abs_path(a.video), abs_path(a.output)
    if not video_path.is_file():
        raise CtvError(f"读不到成片 {video_path}：用 {a.label} 交片时的那一个文件")
    note = read_note(abs_path(a.note)) if a.note else {}
    said = [key for key in ("say", "changed", "open", "decide") if note.get(key)]
    if said:
        raise CtvError(f"--clay-only 不改那一版的话：交片单里只留 answers，去掉 {'、'.join(said)}")
    timeline = read_timeline(abs_path(a.timeline)) if a.timeline else None
    shot_ids = [str(s["id"]) for s in timeline["shots"]] if timeline else None
    clay = clay_items(a.clay, shot_ids)
    if not clay:
        raise CtvError("--clay-only 要写明补哪一镜：--clay 镜号=场景文件，每镜写一次")
    delivery = {
        "film": a.film,
        "label": a.label,
        "video": str(video_path),
        "clay_only": True,
        "clay": clay,
        "answers": check_answers(note.get("answers", []), shot_ids),
        "produced_by": f"deliver.py {package_version()}",
    }
    write_delivery(out_path, delivery)
    return out_path, delivery


def build(a) -> tuple[Path, list[dict], dict]:
    video_path = abs_path(a.video)
    timeline_path = abs_path(a.timeline)
    gates_dir = abs_path(a.gates) if a.gates else None
    note_path = abs_path(a.note) if a.note else None
    out_path = abs_path(a.output)

    note = read_note(note_path) if note_path else {}
    timeline = read_timeline(timeline_path)
    cut_path, burned_progress = resolve_cut(a.cut, timeline, timeline_path)

    actual_frames = video_frames(video_path)
    timeline_frames = timeline["frames"]
    if abs(actual_frames - timeline_frames) > 1:
        raise CtvError(f"成片 {actual_frames} 帧，镜头表 {timeline_frames} 帧，差 "
                       f"{abs(actual_frames - timeline_frames)} 帧：镜头表不是这条成片的。"
                       f"换回和这条成片同一次 assemble 产出的 timeline.json")

    changed, open_items, decide, answers = check_note(note, timeline, a.label)
    if gates_dir:
        gates = read_gates(gates_dir)
        if not gates:
            raise CtvError("--gates 目录里没有检查原文（*.txt）；未验请用 --gates-skipped 说明原因")
        failed = [g['name'] for g in gates if g['ok'] is False]
        # seams is a report, not a gate. Explicit skips keep their null verdict without a warning.
        unchecked = [g['name'] for g in gates if g['ok'] is None and g['name'] != 'seams'
                     and not any(word in g['line'] for word in SKIP_WORDS)]
        if (failed or unchecked) and not a.gates_note.strip():
            issues = [f"{'、'.join(names)} {why}" for names, why in
                      ((failed, '没过'), (unchecked, '没验（没读到结果）')) if names]
            raise CtvError(f"{'；'.join(issues)}，请加 --gates-note '给用户一句说明' 再交")
        # 整份检查在灯里只占一句，不带门的名字：他不认识 check / halfcut，只需要知道有没有事、要不要他管。
        if failed or unchecked:
            head = "检查没过" if failed and not unchecked else \
                f"有 {len(unchecked)} 项检查没验成" if unchecked and not failed else \
                f"检查有没过的，另有 {len(unchecked)} 项没验成"
            open_items.append({"shots": [], "say": f"{head}：{a.gates_note.strip()}"})
    elif a.checking:
        if a.gates_note or a.gates_skipped:
            raise CtvError("--checking 是「先给他看、检查还没做完」，不和 --gates-note / --gates-skipped 一起用")
        gates = [{"name": "检查", "ok": None, "line": CHECKING_LINE}]
    else:
        if not a.gates_skipped or not a.gates_skipped.strip() or a.gates_note:
            raise CtvError("未验请用 --gates-skipped '原因'；--gates-note 只和 --gates 一起用")
        line = f"未验：{a.gates_skipped.strip()}"
        gates = [{"name": "检查", "ok": None, "line": line}]
        open_items.append({"shots": [], "say": line})

    ids = {str(s['id']) for s in timeline['shots']}
    clay = clay_items(getattr(a, 'clay', ()), ids)
    drop = clay_items(getattr(a, 'clay_drop', ()), ids, drop=True)
    delivery = {
        "film": a.film,
        "label": a.label,
        "base": a.base,
        "kind": a.kind,
        "video": str(video_path),
        "timeline": str(timeline_path),
        "cut": str(cut_path) if cut_path else None,
        **({'clay': clay} if clay else {}),
        **({'clay_drop': drop} if drop else {}),
        **({"burnedProgress": True} if burned_progress else {}),
        "cutId": a.cut_id.strip() if isinstance(a.cut_id, str) and a.cut_id.strip() else None,
        "say": note.get("say", ""),
        "changed": changed,
        "open": open_items,
        "decide": decide,
        "gates": gates,
        **({"checking": True} if a.checking else {}),
        "answers": answers,
        "produced_by": f"deliver.py {package_version()}",
    }

    write_delivery(out_path, delivery)
    return out_path, gates, delivery


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video", help="成片（给人看的压缩 mp4）")
    ap.add_argument("--film", help="片子 id，例如 demo（在绑定了片子的导演会话里可省）")
    ap.add_argument("--label", required=True, help="版本号，例如 v05（同一部片里唯一，不重用）")
    ap.add_argument("--timeline", help="镜头表 timeline.json（只有 --clay-only 可以不写）")
    ap.add_argument('--clay', action='append', default=[], help='镜号=场景文件，每镜写一次')
    ap.add_argument('--clay-drop', action='append', default=[], help='镜号=原因，只有他明确要求改掉亲手摆的才写，原因会给他看')
    ap.add_argument("--cut", help="这一版的剪辑表 cut.json（板子上可点的字从它每镜的 texts 读）；"
                                  "不写就用镜头表里记的 cut 字段")
    ap.add_argument("--cut-id", dest="cut_id", help="拼接单 id（clapperboard_notes list 里「拼接单 <id>：…」那个 id；可带 clapperboard-cut: 前缀）")
    evidence = ap.add_mutually_exclusive_group(required=True)
    evidence.add_argument("--gates", help="本版门禁输出目录（读里面的 *.txt）")
    evidence.add_argument("--gates-skipped", help="没做检查的原因（不能代替已有的失败结果）")
    evidence.add_argument("--checking", action="store_true",
                          help="先给他看、检查还没做完（第一版）；检查完用同一版本号、同一成片带 --gates 重交")
    evidence.add_argument("--clay-only", action="store_true",
                          help="给已经交过的一版补白模（同一版本号、同一成片）：只写 --clay 和 --note 里的 answers，那一版别的都不动")
    ap.add_argument("--gates-note", default="", help="检查没过或没读到结果时给用户的一句说明")
    ap.add_argument("--note", help="导演写的 delivery_note.json（say/changed/open/decide/answers）")
    ap.add_argument("--base", help="这一版从哪一版改来的，例如 v04（板子拿它比出改了哪几镜；不写就每一镜都算新拍法）")
    ap.add_argument("--kind", choices=("sample", "guide"), help="sample = 手感样片；guide = 引导片（代码出的灰模）")
    ap.add_argument("-o", dest="output", required=True, help="交片文件输出路径")
    a = ap.parse_args(argv)
    if not a.timeline and not a.clay_only:
        ap.error("the following arguments are required: --timeline")
    try:
        if a.clay_only:
            out_path, delivery = build_clay_only(a)
            print(f"交片文件：{out_path}；只补白模 {len(delivery['clay'])} 镜（{'、'.join(delivery['clay'])}），{a.label} 别的都不动")
            return 0
        out_path, gates, _ = build(a)
    except CtvError as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1
    ok = sum(1 for g in gates if g["ok"] is True)
    bad = sum(1 for g in gates if g["ok"] is False)
    skipped = sum(1 for g in gates if g["ok"] is None and any(word in g["line"] for word in SKIP_WORDS))
    miss = sum(1 for g in gates if g["ok"] is None) - skipped
    summary = gates[0]['line'] if a.gates_skipped or a.checking else f"门禁 {len(gates)} 项：过 {ok}，没过 {bad}，未判定 {miss}" + (f"，不适用 {skipped}" if skipped else "")
    print(f"交片文件：{out_path}；{summary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
