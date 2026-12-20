# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow"]
# ///
"""bridges.py：量「两镜之间接不接得上」和「给没给观众消化时间」。剪完、交片前跑。

程序量得出的部分（pace）直接判；量不出的「中间缺了什么动作」交给不读剧本的模型看切点（pack → 看 → score）。

子命令：
  lint  <script.json>  出片前查剧本：每镜主体/位置/景别、起止状态、观众要懂的一句、承上启下、声音、道具来路、停够（见 lint 注释）
  pace  <cut.json> [--hold-end 2.0] [--hold-new 1.75] [--cps 6]
        换场前停够：每一幕（shot.act）最后一镜 ≥ --hold-end 秒；
        新场交代：每一幕第一镜 ≥ --hold-new 秒（新地点、新角色第一次出现）；
        界面读完：shot.text（屏上要读的字）存在时，时长 ≥ 字数 / --cps + 0.6 秒。
        每条给「补多少帧」。
  pack  <film.mp4> --timeline <tl.json> -o <dir>
        每个切点导出一张「左 = 前一镜最后一帧 | 右 = 后一镜第一帧」，只标「第 k 刀」，不给镜头名和剧本；
        刀号 → 镜头 id 写在 <dir>.map.json（包外，看的人拿不到）。还写 <dir>/ASK.md（给看的模型的题）。
  score <dir>.map.json <answer.json…>
        answer.json = {"viewer": "...", "cuts": {"1": {"ok": true|false, "missing": "缺的动作"}…}}。
        同一刀 ≥2 位判「接不上」= FAIL（附缺的动作）；1 位判 = 提示。
退出码 0 PASS / 1 FAIL / 2 用法错。
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ASK = """# 看切点

你会看到一组图，每张是一个切点：**左 = 前一个镜头的最后一帧，右 = 下一个镜头的第一帧**。你没有剧本，只凭画面判断。
对每一刀回答：
1. 左图结束时发生到哪了？右图开始时是什么状态？
2. 一个第一次看片的观众，能不能直接从左接到右（换机位、换地点都可以，只要因果和关系看得懂）？
3. 接不上的话，中间缺了哪个动作 / 哪个交代（一句话，例：「没看到人物打开门」「不知道这两个地方是什么关系」）？

只写你看到的，不要猜剧情帮它圆。输出 JSON（只要这个）：
{"viewer": "<你的名字>", "cuts": {"1": {"ok": true, "missing": ""}, "2": {"ok": false, "missing": "…"}, ...}}
"""


def fps_of(cut):
    return cut.get("fps", 24)


def pace(a):
    cut = json.loads(Path(a.cut).read_text())
    fps = fps_of(cut)
    shots = cut["shots"]
    bad = []
    for k, s in enumerate(shots):
        dur = s["frames"] / fps
        act = s.get("act")
        first = act is not None and (k == 0 or shots[k - 1].get("act") != act)
        last = act is not None and k + 1 < len(shots) and shots[k + 1].get("act") != act
        need, why = 0.0, []
        if last and dur < a.hold_end:
            need, why = max(need, a.hold_end), why + [f"换场前停够（下一镜进「{shots[k + 1].get('act')}」）"]
        if first and k > 0 and dur < a.hold_new:
            need, why = max(need, a.hold_new), why + ["新场交代"]
        txt = s.get("text")
        if txt:
            r = len(txt) / a.cps + 0.6
            if dur < r:
                need, why = max(need, r), why + [f"界面 {len(txt)} 字读完要 {r:.1f}s"]
        if why:
            bad.append((s["id"], dur, need, "；".join(why), round((need - dur) * fps)))
    for sid, dur, need, why, add in bad:
        print(f"  {sid:8s} {dur:4.2f}s < {need:.2f}s  {why} → 补 {add} 帧（源素材不够就补一个反应镜/空镜）")
    print(f"pace：{len(shots)} 镜，{len(bad)} 处不够")
    print("结果：" + ("FAIL" if bad else "PASS"))
    return 1 if bad else 0


def pack(a):
    from PIL import Image, ImageDraw, ImageFont
    tl = json.loads(Path(a.timeline).read_text())
    # assemble.py 的 timeline.json：{"frames": 总帧数, "shots": [{"id", "start", "end"}...]}
    bounds = [(s["id"], s["start"]) for s in tl["shots"]]
    # 整包替换，避免混入上一轮的切点。
    final = Path(str(a.out).rstrip("/"))
    out = final.with_name(final.name + ".tmp")
    if out.exists():
        import shutil
        shutil.rmtree(out)
    out.mkdir(parents=True)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 36, index=2)
    except OSError:
        font = ImageFont.load_default()
    mp = {}
    for k in range(1, len(bounds)):
        f = bounds[k][1]
        tiles = []
        for n in (f - 1, f):
            raw = subprocess.run(["ffmpeg", "-v", "error", "-i", a.film, "-vf", f"select=eq(n\\,{n}),scale=800:450",
                                  "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
            tiles.append(Image.frombytes("RGB", (800, 450), raw) if len(raw) == 800 * 450 * 3 else Image.new("RGB", (800, 450)))
        im = Image.new("RGB", (1612, 500), "white")
        im.paste(tiles[0], (0, 50))
        im.paste(tiles[1], (812, 50))
        d = ImageDraw.Draw(im)
        d.text((10, 6), f"第 {k} 刀    左：前一镜最后一帧    右：下一镜第一帧", fill="black", font=font)
        im.save(out / f"cut_{k:03d}.jpg", quality=82)
        mp[str(k)] = {"from": bounds[k - 1][0], "to": bounds[k][0], "frame": f}
    import hashlib
    n = len(mp)
    mp["_film"] = {"cuts": n, "sha": hashlib.sha1((a.film + json.dumps(mp, sort_keys=True)).encode()).hexdigest()[:10]}
    (out / "ASK.md").write_text(ASK + f"\n共 {n} 刀：cut_001.jpg … cut_{n:03d}.jpg\n"
                                f"包号 {mp['_film']['sha']}：JSON 里加一项 \"pack\": \"{mp['_film']['sha']}\"\n")
    if final.exists():
        import shutil
        shutil.rmtree(final)
    out.rename(final)
    Path(str(final) + ".map.json").write_text(json.dumps(mp, ensure_ascii=False, indent=1))
    print(f"→ {final}/（{len(mp) - 1} 刀，包号 {mp['_film']['sha']}）；对照表 {final}.map.json（别给看的人）")
    return 0


def score(a):
    mp = json.loads(Path(a.map).read_text())
    meta = mp.pop("_film", None)
    votes = {}
    for p in a.answers:
        ans = json.loads(Path(p).read_text())
        # 答案必须对着这一包：刀数一致；包里有包号时答案也要带同一个 pack（ASK.md 让观众抄 PACK_ID）
        if set(ans.get("cuts", {})) != set(mp) or (meta and ans.get("pack") and ans["pack"] != meta["sha"]):
            print(f"{p}：答的是 {len(ans.get('cuts', {}))} 刀 / 包号 {ans.get('pack')}，对照表是 {len(mp)} 刀 / "
                  f"{meta and meta['sha']}——盲看时包被重写过，或答漏了；这份作废，重新看。", file=sys.stderr)
            return 2
        for k, v in ans.get("cuts", {}).items():
            if not v.get("ok", True):
                votes.setdefault(k, []).append((ans.get("viewer", p), v.get("missing", "")))
    fail = {k: v for k, v in votes.items() if len(v) >= 2}
    for k in sorted(votes, key=int):
        m = mp.get(k, {})
        tag = "FAIL" if k in fail else "提示"
        print(f"  {tag} 第 {k} 刀 {m.get('from')}→{m.get('to')}：" + "；".join(f"{w}: {x}" for w, x in votes[k]))
    print(f"score：{len(mp)} 刀，{len(fail)} 刀 ≥2 位看不懂，{len(votes) - len(fail)} 刀 1 位")
    print("结果：" + ("FAIL" if fail else "PASS"))
    return 1 if fail else 0


SIZES = {"大特写", "特写", "近景", "中景", "全景", "远景"}
SPOTS = {"左", "中", "右", "左上", "上", "右上", "左下", "下", "右下", "满屏"}
NEED = ["id", "act", "dur_s", "main", "start", "end", "viewer_gets", "because", "hands_to", "sound"]


def lint(a):
    """校验分镜主体、位置、动作与声音。
    每镜：main = {what 唯一主体, where 画面位置, size 景别}；minor = 次要元素（可空，但写了就不许和主体抢：≤3 个）；
    start / end = 这一镜开始、结束时主体的状态（具体到手里拿着什么、在哪）；viewer_gets = 观众这一镜要看懂的一句话；
    because = 承接上一镜的什么（第一镜写「开场」）；hands_to = 交给下一镜什么；text = 屏上要读的字（有界面才写）；
    sound = 声音（禁止人声：写「无人声」或具体音效）。还查：上一镜 end 和这一镜 start 是否明说了衔接（because 非空），
    同一幕首尾停够（与 pace 同一把尺子，出片前就量），道具凭空出现（start 里出现的道具要在前面某镜 end 或本镜 because 里交代过）。"""
    sc = json.loads(Path(a.script).read_text())
    shots = sc["shots"]
    errs = []
    props_seen = set()
    for k, s in enumerate(shots):
        sid = s.get("id", f"#{k}")
        miss = [f for f in NEED if not s.get(f)]
        if miss:
            errs.append(f"{sid}：缺 {', '.join(miss)}")
            continue
        m = s["main"]
        if not isinstance(m, dict) or not m.get("what") or m.get("where") not in SPOTS or m.get("size") not in SIZES:
            errs.append(f"{sid}：main 要写 what（唯一主体）/ where（{'/'.join(sorted(SPOTS))}）/ size（{'/'.join(sorted(SIZES))}）")
        if len(s.get("minor", [])) > 3:
            errs.append(f"{sid}：次要元素 {len(s['minor'])} 个 > 3，主次会乱")
        if "人声" in s["sound"] and "无人声" not in s["sound"]:
            errs.append(f"{sid}：无人声分镜的 sound 中含有人声")
        for p in s.get("props_in", []):
            if p not in props_seen and p not in s["because"]:
                errs.append(f"{sid}：开场手里/画面里有「{p}」，前面没交代它从哪来（because 里写清，或前一镜演出来）")
        props_seen.update(s.get("props_out", []))
        props_seen.update(s.get("props_in", []))
        act = s["act"]
        last = k + 1 < len(shots) and shots[k + 1].get("act") != act
        first = k > 0 and shots[k - 1].get("act") != act
        if last and s["dur_s"] < a.hold_end:
            errs.append(f"{sid}：这一幕最后一镜 {s['dur_s']}s < {a.hold_end}s（换场前停够）")
        if first and s["dur_s"] < a.hold_new:
            errs.append(f"{sid}：新场第一镜 {s['dur_s']}s < {a.hold_new}s（新场交代）")
        if s.get("text") and s["dur_s"] < len(s["text"]) / a.cps + 0.6:
            errs.append(f"{sid}：屏上 {len(s['text'])} 字，{s['dur_s']}s 读不完（要 {len(s['text']) / a.cps + 0.6:.1f}s）")
    for e in errs:
        print("  " + e)
    print(f"lint：{len(shots)} 镜，{len(errs)} 处")
    print("结果：" + ("FAIL" if errs else "PASS"))
    return 1 if errs else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest="cmd", required=True)
    p = sp.add_parser("lint")
    p.add_argument("script")
    p.add_argument("--hold-end", type=float, default=2.0)
    p.add_argument("--hold-new", type=float, default=1.75)
    p.add_argument("--cps", type=float, default=6.0)
    p = sp.add_parser("pace")
    p.add_argument("cut")
    p.add_argument("--hold-end", type=float, default=2.0)
    p.add_argument("--hold-new", type=float, default=1.75)
    p.add_argument("--cps", type=float, default=6.0)
    p = sp.add_parser("pack")
    p.add_argument("film")
    p.add_argument("--timeline", required=True)
    p.add_argument("-o", "--out", required=True)
    p = sp.add_parser("score")
    p.add_argument("map")
    p.add_argument("answers", nargs="+")
    a = ap.parse_args()
    return {"lint": lint, "pace": pace, "pack": pack, "score": score}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
