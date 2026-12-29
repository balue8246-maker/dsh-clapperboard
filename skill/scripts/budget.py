#!/usr/bin/env python3
"""花费：提交之前就算清楚，过了他定的上限就一条都不提交。

三样东西：
- 价目 `prices.json`：官方价和计费公式。视频按 token 计费的，提交前就能算准（175 条真账和公式一条不差）。
- 上限 `<片目录>/.cb-budget.json`：只有他在板子上能改（host/budget.js 写），这里只读。
- 账 `<片目录>/gen/calls.jsonl`：gen.py 每次真调用一行，`cost` 写这一条花了多少、怎么来的。

闸门在 gen.py 提交之前、整批一起算：放得下才提交，放不下整批都不提交，已经拍好的不受影响。
没提交成的原因写进 `<片目录>/.cb-budget-ask.json`，板子拿它问他要不要调高。

他设了上限的片，提交前还要过两道省钱的关（没设上限只提醒）：
- 每条视频写 `need`（成片里这一镜用几秒）。四部片真拍了 259 秒只用上 121 秒，七成浪费是同一条里剪掉的：
  一条最少买 4 秒，一镜平均只用 2 秒。明显能省的先改拍法；有理由照原样拍，加 --as-is "理由"。
- HappyWan 默认 1080p，换 720p 价钱省一半（参考视频输入秒也一起计费，差价里要算上）。
- 同一镜拍满 3 条还不成，先换拍法，写上 `change`。
任务里可写的计划字段：need 几秒、scene 同一处同一批人的写同一个名字、shot 哪一镜（几条同一镜的写一样）、change 这次换了什么。

命令：
  budget.py show <片目录> [--json]                     花了多少、还剩多少、用上了几成
  budget.py plan <片目录> <jobs.json> <任务名…>        这一批要花多少、哪几条可以省（不提交任何东西）
  budget.py preflight <片目录> <jobs.json> [任务名…] [--json]
                                                       每条估算费用、need、单有效秒费用、参考视频输入秒；短片首次批拍先拍一条的提醒
"""
from __future__ import annotations

import argparse
import fcntl
import json
import math
import os
import re
import sys
import time
from contextlib import contextmanager
from pathlib import Path

CAP, ASK, LOCK, SPEND = ".cb-budget.json", ".cb-budget-ask.json", ".cb-budget.lock", ".cb-spend.json"
PRICES = Path(__file__).with_name("prices.json")
TRIES = 3            # 同一镜拍到第几条还没有能用的，就先换拍法
PENDING = 1800       # 占了位却没有任务号的，过这么久不再算（进程被杀、没提交出去）
PLAN_FIELDS = ("need", "scene", "shot", "change")      # 只给这里看，不发给供应商
WASTE = 0.25         # 能省到这个比例就先停一下
SHORT_FILM = 20      # 整批 need 不到这么多秒算短片：第一次开拍别一口气全提交
FIRST_BATCH = 3      # 短片一次提交这么多条付费视频镜头，就先只拍最贵或最不稳的那一条
ADVICE_SHORT = "这条片不到 20 秒，建议先只拍最贵或最不稳的那 1 个镜头看效果，再一起拍其余镜头，少花冤枉钱。"


class Stop(Exception):
    """这一批先不提交，消息里写清为什么、接下来做什么。"""


def _json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def prices() -> dict:
    return _json(PRICES, {}) or {}


def money(n) -> str:
    n = float(n or 0)
    return f"{n:.2f}".rstrip("0").rstrip(".") if n < 10 else f"{n:.0f}"


# ------------------------------------------------------------------ 一条要多少
def _num(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 else None


def video_seconds(job: dict, proj: Path) -> float | None:
    """参考视频一共几秒（也计费）。有一条量不出来就是 None，不当 0。"""
    from providers.common import probe_video_duration  # 只有带参考视频的任务才要 ffprobe
    total, items = 0.0, list(job.get("reference_videos") or []) + list(job.get("ref_videos") or [])
    items += [job[k] for k in ("target_video", "video") if job.get(k)]
    for item in items:
        path = item.get("path") if isinstance(item, dict) else item
        if not path or re.match(r"https?://", str(path)):
            return None
        path = Path(path).expanduser()
        try:
            total += probe_video_duration(path if path.is_absolute() else proj / path)
        except Exception:  # noqa: BLE001 - 量不出来就说不知道
            return None
    return total


def estimate(job: dict, aid: str, model: str | None, proj: Path, table: dict | None = None) -> dict:
    """→ {cny, tokens, basis}。basis：formula（公式算的）/ flat（按次或按秒）/ plan（包在订阅里）/ unknown（价目里没有）。"""
    row = ((table or prices()).get("adapters") or {}).get(aid)
    if not row:
        return {"cny": None, "tokens": None, "basis": "unknown"}
    kind = row.get("bill")
    if kind == "plan":
        return {"cny": 0.0, "tokens": None, "basis": "plan"}
    if kind == "each":
        return {"cny": round(row["cny"] * int(job.get("n") or 1), 4), "tokens": None, "basis": "flat"}
    rates = next((r for r in row.get("models") or [] if r["match"] in re.sub(r"[^a-z0-9]", "", str(model or "").lower())), None)
    if not rates:
        return {"cny": None, "tokens": None, "basis": "unknown"}
    seconds = _num(job.get("duration")) or (None if job.get("duration") == -1 else row.get("default_seconds"))
    has_video = any(job.get(k) for k in ("reference_videos", "ref_videos", "target_video", "video"))
    taken = video_seconds(job, proj) if has_video else 0.0
    if job.get("duration") == -1 and has_video:
        seconds = taken                                     # 照原片长度改
    res = str(job.get("resolution") or ("480p" if job.get("draft") else row.get("default_resolution"))).lower()
    price = ((rates.get("video_in") if has_video else None) or rates["cny"]).get(res)
    if seconds is None or taken is None or price is None:
        return {"cny": None, "tokens": None, "basis": "unknown"}
    if has_video and row.get("input_min_seconds"):
        taken = max(taken, row["input_min_seconds"])        # 参考视频有最低计费秒数：宁可多算
    if kind == "second":
        return {"cny": round(price * (seconds + (taken if row.get("input_counts") else 0)), 4), "tokens": None, "basis": "flat"}
    ratio = str(job.get("ratio") or "adaptive")
    size = (row["sizes"].get(res) or {})
    # adaptive 跟着首帧走，提交前不一定知道：按这一档里最大的算，不少算。
    area = size.get(ratio) or (max((w * h, (w, h)) for w, h in size.values())[1] if size else None)
    if not area:
        return {"cny": None, "tokens": None, "basis": "unknown"}
    tokens = round((row["fps"] * (seconds + taken) + 1) * area[0] * area[1] / 1024)
    return {"cny": round(tokens * price / 1e6, 4), "tokens": tokens, "basis": "formula"}


def settle(est: dict, tokens) -> dict:
    """供应商回了真用量，就用真的。"""
    n = _num(tokens)
    if n is None or est.get("cny") is None or not est.get("tokens"):
        return {**est}
    return {"cny": round(est["cny"] * n / est["tokens"], 4), "tokens": int(n), "basis": "returned"}


# ------------------------------------------------------------------ 账
def calls(proj: Path) -> list[dict]:
    try:
        lines = (proj / "gen" / "calls.jsonl").read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if isinstance(rec, dict):
            out.append(rec)
    return out


def _age(rec: dict, now: float) -> float:
    try:
        return now - time.mktime(time.strptime(str(rec.get("ts"))[:19], "%Y-%m-%dT%H:%M:%S"))
    except ValueError:
        return float("inf")


def cost_of(rec: dict, proj: Path, table: dict, now: float) -> dict | None:
    """这一条算多少。None = 没花钱（没提交出去，或供应商说没拍成）。"""
    status, tid = rec.get("status"), rec.get("task_id")
    if status == "reserved" and not tid:
        return rec.get("cost") if _age(rec, now) < PENDING else None
    if status == "failed" and not rec.get("maybe_billed"):
        return None
    if rec.get("cost"):
        return rec["cost"]
    # 有这本账之前的调用：照公式补算。
    return estimate(rec.get("params") or {}, rec.get("adapter") or "", rec.get("model"), proj, table)


def root_of(proj: Path) -> Path:
    """上限写在片目录里。从子目录里跑也算这部片的，不能绕过去。"""
    for d in (proj, *list(proj.parents)[:4]):
        if (d / CAP).is_file():
            return d
    return proj


def _book_dirs(root: Path) -> list[Path]:
    """这部片的账：根目录和下一两层的子片目录（v01/、versions/v02/ 这种）。"""
    return [root, *sorted({p.parent.parent for pat in ("*/gen/calls.jsonl", "*/*/gen/calls.jsonl") for p in root.glob(pat)})]


def bills(root: Path) -> list[tuple[dict, dict]]:
    """[(记录, 花费)]，一个任务只算一次：等超时后续等回来的，两行是同一条。"""
    table, now, kept = prices(), time.time(), {}
    for proj in _book_dirs(root):
        for rec in calls(proj):
            kept[rec.get("task_id") or rec.get("call_id") or id(rec)] = (rec, cost_of(rec, proj, table, now))
    return [(rec, cost) for rec, cost in kept.values() if cost is not None]


def ledger(root: Path) -> dict:
    """花了多少。unknown 是价目里没有、算不进来的条数：有就要说，不能当成没花。"""
    out = {"spent": 0.0, "tokens": 0, "takes": 0, "unknown": 0}
    for rec, cost in bills(root):
        if cost.get("cny") is None:
            out["unknown"] += 1
            continue
        out["spent"] += cost["cny"]
        out["tokens"] += cost.get("tokens") or 0
        out["takes"] += str(rec.get("cap") or "").startswith("vid")
    out["spent"] = round(out["spent"], 2)
    return out


def shot_before(root: Path) -> bool:
    """这部片里有没有已经成功拍成的视频（判断是不是首次开拍）。"""
    for proj in _book_dirs(root):
        for rec in calls(proj):
            if rec.get("status") == "ok" and str(rec.get("cap") or "").startswith("vid"):
                return True
    return False


def note_spend(root: Path):
    """板子上那行数从这里读。写不了不碍事。"""
    try:
        _put(root / SPEND, {**ledger(root), "at": _now()})
    except OSError:
        pass


def cap_of(root: Path) -> float | None:
    return _num((_json(root / CAP, {}) or {}).get("cap"))


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _put(path: Path, doc: dict):
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


# ------------------------------------------------------------------ 闸门
@contextmanager
def held(proj: Path):
    """几个 gen.py 一起跑时，一次只有一个在「看账、占位」。"""
    with open(proj / LOCK, "a+") as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def check(root: Path, batch: list[dict]) -> dict:
    """batch：[{name, job, cost}]。放得下就回账；放不下抛 Stop，并把要问他的写给板子。调用者拿着 held()。"""
    book, cap = ledger(root), cap_of(root)
    need = round(sum(b["cost"]["cny"] or 0 for b in batch), 2)
    if cap is None or need == 0 or book["spent"] + need <= cap + 0.005:
        (root / ASK).unlink(missing_ok=True)
        return {**book, "cap": cap, "need": need}
    left = max(0.0, round(cap - book["spent"], 2))
    _put(root / ASK, {"need": need, "left": left, "cap": cap, "spent": book["spent"], "count": len(batch),
                      "names": [b["name"] for b in batch], "at": _now()})
    raise Stop(
        f"花费上限不够，这一批 {len(batch)} 条都没有提交：要约 ¥{money(need)}，上限 ¥{money(cap)} 里还剩 ¥{money(left)}。\n"
        "  板子上已经在问他要不要调高，上限只有他能改，别去改上限文件，也别拆成小批绕过去。他点了会有话发过来。\n"
        "  等他的时候先做不花钱的：用已经拍好的素材把片子拼完整交给他看；用 `budget.py plan` 找这一批里能省的；\n"
        "  只剩最要紧的几条放得下，就单独提交那几条。")


# ------------------------------------------------------------------ 怎么省
def tries(root: Path, name: str, job: dict) -> list[dict]:
    """同一镜已经拍成的几条：写了 shot 的按 shot，没写的按任务名。不从名字里猜（door1 和 door2 可能是两镜）。"""
    shot = str(job.get("shot") or name)
    return [r for r, _ in bills(root) if r.get("status") == "ok" and str(r.get("cap") or "").startswith("vid")
            and str((r.get("params") or {}).get("shot") or r.get("task")) == shot]


def stuck(root: Path, name: str, job: dict) -> str | None:
    """同一镜拍了几条都没成：没说清这次换了什么，就先别再拍。"""
    done, change = tries(root, name, job), str(job.get("change") or "").strip()
    told = {str((r.get("params") or {}).get("change") or "").strip() for r in done}
    if len(done) < TRIES or (change and change not in told):
        return None
    return (f"「{job.get('shot') or name}」已经拍了 {len(done)} 条，照原样再拍多半还是同样的毛病。"
            "先看这几条里有没有能剪出来用的一段；没有就换拍法：换首帧、拆成两个简单动作、用白模定走位，或者改成不需要这个动作的一镜。"
            "换好以后在任务里写 \"change\": \"这次换了什么\"，再提交。")


def pending(root: Path, name: str, job: dict) -> str | None:
    """同一个请求已经提交过、没等到结果：续等，不重拍。正在等的（另一条命令在跑）不算。"""
    params = {k: v for k, v in job.items() if k != "kind"}
    for r, cost in reversed(bills(root)):
        if r.get("task") != name or not r.get("task_id") or r.get("params") != params:
            continue
        if (r.get("status") == "failed" and r.get("maybe_billed")) or (r.get("status") == "created" and _age(r, time.time()) > PENDING):
            return (f"「{name}」上次已经提交过，还没取回来。用 --resume {r['task_id']} 接着等；重新提交会再花一次钱。")
        return None
    return None


def savings(root: Path, batch: list[dict]) -> dict:
    """这一批能省多少。只说算得出来的。→ {lines, saved, share, blank}；blank 是没写 need 的。"""
    table, lines, alone, paid = prices(), [], 0.0, 0.0
    blank, scenes, short = [], {}, []
    capped = cap_of(root) is not None
    for b in batch:
        cost, job = b["cost"].get("cny"), b["job"]
        if not cost or not str(b.get("cap") or "").startswith("vid.") or b.get("cap") == "vid.edit":
            continue
        paid += cost
        need, asked, row = _num(job.get("need")), _num(job.get("duration")) or 5, table["adapters"][b["aid"]]
        best = 0.0
        if need is None:
            blank.append(b["name"])
        else:
            if job.get("scene"):
                scenes.setdefault(str(job["scene"]), []).append((b, need, asked))
            fit = max(row["min_seconds"], math.ceil(need + 0.5))
            if fit < asked:
                now = estimate({**job, "duration": fit}, b["aid"], b["model"], root, table)["cny"]
                best = cost - (now or cost)
                lines.append(f"「{b['name']}」只用 {money(need)} 秒，拍 {fit} 秒就够：少约 ¥{money(best)}。")
            other = b.get("short")
            if other and need <= 3:
                secs = max(table["adapters"][other]["min_seconds"], math.ceil(need + 0.5))
                res = job.get("resolution") or row["default_resolution"]
                now = estimate({**{k: v for k, v in job.items() if k != "model"}, "duration": secs, "resolution": res}, other, "HappyWan", root, table)["cny"]
                if now is not None and cost - now > best + 0.01:
                    best = cost - now
                    short.append((b["name"], cost, now))
        # HappyWan 默认 1080p，换 720p 省一半。参考视频的输入秒也按同一档单价计费，差价要把输入一起算。
        if b["aid"] == "mopass:happywan" and (need is not None or capped):
            res = str(job.get("resolution") or row.get("default_resolution") or "").lower()
            if res == "1080p":
                alt = estimate({**job, "resolution": "720p"}, b["aid"], b["model"], root, table).get("cny")
                if alt is not None and cost - alt > 0.01:
                    diff = cost - alt
                    has_ref = any(job.get(k) for k in ("reference_videos", "ref_videos", "target_video", "video"))
                    taken = video_seconds(job, root) if has_ref else 0.0
                    inside = f"成片 {money(asked)} 秒" + (f" + 参考视频输入 {money(taken)} 秒" if taken else "")
                    lines.append(f"「{b['name']}」现在是 HappyWan 1080p（{inside}，约 ¥{money(cost)}）；"
                                 f"换 \"resolution\": \"720p\" 约 ¥{money(alt)}（同样含参考视频输入秒），少约 ¥{money(diff)}（省一半）。")
                    best = max(best, diff)
        alone += best
    if short:
        lines.append(f"{'、'.join(n for n, *_ in short)} 成片里都只用 3 秒以内，却要买满 4 秒。换 \"provider\": \"mopass:happywan\"、写上 \"resolution\": \"720p\"（不写按 1080p 收，贵一倍），只拍 2 到 4 秒，"
                     f"约 ¥{money(sum(c for _, c, _ in short))} 变 ¥{money(sum(n for *_, n in short))}。没这么拍过的，先拿一镜试画面够不够好。")
    together = 0.0
    for scene, group in scenes.items():
        row = table["adapters"][group[0][0]["aid"]]
        need, asked = sum(n for _, n, _ in group), sum(a for *_, a in group)
        one, cost = max(row["min_seconds"], math.ceil(need + 1)), sum(b["cost"]["cny"] for b, *_ in group)
        if len(group) > 1 and one <= row["max_seconds"] and one < asked:
            less = cost * (1 - one / asked)
            together += less
            lines.append(f"「{scene}」这 {len(group)} 镜一共只用 {money(need)} 秒，分开要买 {money(asked)} 秒。写成一条 {one} 秒、按「镜头1」「镜头2」的次序拍，再剪开：少约 ¥{money(less)}。")
    saved = max(alone, together)
    return {"lines": lines, "saved": round(saved, 2), "share": saved / paid if paid else 0.0, "blank": blank}


def _paid_video(batch: list[dict]) -> list[dict]:
    """这一批里的付费视频镜头：包在订阅里的不算；价目里没有的也算，只是钱不知道。"""
    return [b for b in batch if str(b.get("cap") or "").startswith("vid") and b["cost"].get("basis") != "plan"]


def advisories(root: Path, batch: list[dict]) -> list[str]:
    """提交前该说的一句白话，不拦提交。"""
    paid = _paid_video(batch)
    if len(paid) < FIRST_BATCH or shot_before(root):
        return []
    needs = [_num(b["job"].get("need")) for b in paid]
    if any(n is None for n in needs) or sum(needs) > SHORT_FILM:
        return []
    return [ADVICE_SHORT]


def preflight(root: Path, batch: list[dict]) -> dict:
    """每条任务的估算费用、need（有效入片秒）、单有效秒费用、参考视频输入秒；提醒放 advisories。"""
    table = prices()
    tasks, total_cny, total_need, paid = [], 0.0, 0.0, _paid_video(batch)
    for b in batch:
        job, cost = b["job"], b["cost"]
        cny, need = cost.get("cny"), _num(job.get("need"))
        has_ref = any(job.get(k) for k in ("reference_videos", "ref_videos", "target_video", "video"))
        taken = video_seconds(job, root) if has_ref else 0.0
        row = (table.get("adapters") or {}).get(b["aid"]) or {}
        res = str(job.get("resolution") or ("480p" if job.get("draft") else row.get("default_resolution")) or "").lower() or None
        tasks.append({
            "name": b["name"], "cap": b.get("cap"), "adapter": b.get("aid"), "model": b.get("model"),
            "resolution": res, "cny": cny, "basis": cost.get("basis"), "need": need,
            "cny_per_used_sec": round(cny / need, 2) if cny is not None and need else None,
            "reference_seconds": None if taken is None else round(taken, 2),
        })
    for b in paid:
        total_cny += b["cost"].get("cny") or 0.0
        total_need += _num(b["job"].get("need")) or 0.0
    first = not shot_before(root)
    needs = [_num(b["job"].get("need")) for b in paid]
    short = len(paid) >= FIRST_BATCH and all(n is not None for n in needs) and sum(needs) <= SHORT_FILM
    known = all(b["cost"].get("cny") is not None for b in paid)
    return {
        "project": str(root), "cap": cap_of(root), "spent": ledger(root)["spent"],
        "tasks": tasks, "total_cny": round(total_cny, 2), "total_need": round(total_need, 2),
        "cny_per_used_sec": round(total_cny / total_need, 2) if total_need and known else None,
        "paid_video_shots": len(paid), "first_shoot": first, "short_film": short,
        "advisories": advisories(root, batch),
    }


def gate(root: Path, batch: list[dict], as_is: str | None = None) -> dict:
    """提交前的全部判断，一处定。调用者拿着 held()；不该提交就抛 Stop。"""
    for b in batch:
        if why := pending(root, b["name"], b["job"]):
            raise Stop(why)
    if cap_of(root) is not None:
        blind = [b["name"] for b in batch if str(b.get("cap") or "").startswith("vid") and b["cost"]["cny"] is None]
        if blind:                                               # 算不出钱的视频，上限管不住：不放行，也没有绕过去的写法
            raise Stop(f"这部片设了花费上限，{'、'.join(blind)} 算不出要多少钱，没有提交。写明 duration 和 resolution，参考视频先下载到本地；"
                       "用的模型不在 prices.json 里，就换一个有价目的。只能用它的话，跟他说这一家算不出价钱，要先取消上限才能拍。")
        for b in batch:
            if b["cost"].get("cny") and (why := stuck(root, b["name"], b["job"])):
                raise Stop(why)
        got = savings(root, batch)
        if not as_is and got["blank"]:
            raise Stop(f"这部片设了花费上限。{'、'.join(got['blank'])} 还没写 need（成片里这一镜用几秒），写上再提交；"
                       "拿不准就先用静图把全片排一遍，时长就有了。同一处、同一批人的几镜，scene 写同一个名字。")
        if not as_is and got["share"] >= WASTE:
            raise Stop(f"这一批换个拍法能少花约 ¥{money(got['saved'])}（{got['share']:.0%}），先没提交：\n  - " + "\n  - ".join(got["lines"]) +
                       "\n  挑合适的改任务文件。有理由照原样拍，就加 --as-is \"理由\"。")
    return check(root, batch)


# ------------------------------------------------------------------ 命令
def yields(root: Path) -> dict:
    """拍了几秒、成片用了几秒。只数视频模型拍的；读不到剪辑表就不说用了几秒。"""
    from providers.common import probe_video_duration
    outputs = {}
    for r, _ in bills(root):
        if r.get("status") == "ok" and str(r.get("cap") or "").startswith("vid") and r.get("output"):
            try:
                outputs[str(Path(r["output"]).resolve())] = _num(r.get("duration")) or probe_video_duration(Path(r["output"]))
            except Exception:  # noqa: BLE001 - 文件挪走了：那一条不算
                continue
    cuts = sorted((p for p in (*root.glob("cuts/*.json"), *root.glob("*/cuts/*.json")) if isinstance((_json(p) or {}), dict) and (_json(p) or {}).get("shots")),
                  key=lambda p: p.stat().st_mtime)
    used, hit = 0.0, False
    for shot in (_json(cuts[-1], {}) or {}).get("shots") or [] if cuts else []:
        path = Path(str(shot.get("src") or ""))
        if str((path if path.is_absolute() else cuts[-1].parent / path).resolve()) not in outputs:
            continue
        segs = shot.get("segs") or ([[shot["in"], shot["in"] + shot["frames"] * (shot.get("speed") or 1)]] if "in" in shot and "frames" in shot else [])
        used, hit = used + sum(max(0, g[1] - g[0]) for g in segs) / 24, True
    return {"shot_seconds": round(sum(outputs.values()), 1), "used_seconds": round(used, 1) if hit else None}


def main() -> int:
    ap = argparse.ArgumentParser(description="花费：花了多少、还剩多少、这一批要多少、哪里能省。不提交任何东西。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    show = sub.add_parser("show")
    show.add_argument("proj")
    show.add_argument("--json", action="store_true")
    plan = sub.add_parser("plan")
    plan.add_argument("proj")
    plan.add_argument("jobs")
    plan.add_argument("names", nargs="+")
    plan.add_argument("--config")
    pre = sub.add_parser("preflight")
    pre.add_argument("proj")
    pre.add_argument("jobs")
    pre.add_argument("names", nargs="*")
    pre.add_argument("--config")
    pre.add_argument("--json", action="store_true")
    a = ap.parse_args()
    root = root_of(Path(a.proj).expanduser().resolve())
    cap, book = cap_of(root), ledger(root)
    if a.cmd == "show":
        book = {**book, "cap": cap, **yields(root)}
        note_spend(root)
        if a.json:
            print(json.dumps(book, ensure_ascii=False))
            return 0
        print(f"花了约 ¥{money(book['spent'])}" + (f"，上限 ¥{money(cap)}，还剩 ¥{money(max(0, cap - book['spent']))}" if cap else "，没有设上限"))
        if book["shot_seconds"]:
            print(f"拍了 {money(book['shot_seconds'])} 秒" + (f"，成片用上 {money(book['used_seconds'])} 秒" if book["used_seconds"] is not None else ""))
        if book["unknown"]:
            print(f"另有 {book['unknown']} 条不知道价钱，没算进来")
        return 0
    import gen
    jobs = _json(Path(a.jobs).expanduser(), {}) or {}
    names = a.names if a.cmd == "plan" else (a.names or list(jobs))
    if not names:
        print("错误：任务文件里没有任务。", file=sys.stderr)
        return 2
    missing = [n for n in names if n not in jobs]
    if missing:
        print(f"错误：任务文件里没有 {', '.join(missing)}。", file=sys.stderr)
        return 2
    batch = gen.price_batch(root, {n: jobs[n] for n in names}, a.config)
    if a.cmd == "preflight":
        report = preflight(root, batch)
        if a.json:
            print(json.dumps(report, ensure_ascii=False))
            return 0
        for line in preflight_lines(report):
            print(line)
        return 0
    for line in summary(root, batch, book, cap):
        print(line)
    return 0


def preflight_lines(report: dict) -> list[str]:
    out = []
    for t in report["tasks"]:
        bits = ["不知道价钱，没算进来" if t["cny"] is None else f"约 ¥{money(t['cny'])}",
                "need " + (f"{money(t['need'])} 秒" if t["need"] is not None else "没写"),
                "单有效秒 " + (f"¥{t['cny_per_used_sec']:.2f}" if t["cny_per_used_sec"] is not None else "算不出")]
        if t["reference_seconds"]:
            bits.append(f"参考视频输入 {money(t['reference_seconds'])} 秒")
        out.append(f"{t['name']}：" + "，".join(bits))
    out.append(f"合计：约 ¥{money(report['total_cny'])}，need {money(report['total_need'])} 秒" +
               (f"，单有效秒 ¥{report['cny_per_used_sec']:.2f}" if report["cny_per_used_sec"] is not None else "") +
               f"；付费视频镜头 {report['paid_video_shots']} 条" +
               (f"；上限 ¥{money(report['cap'])}，已花约 ¥{money(report['spent'])}" if report["cap"] else "；没有设上限"))
    out += ["提醒：" + line for line in report["advisories"]]
    return out


def summary(root: Path, batch: list[dict], book: dict, cap: float | None) -> list[str]:
    out = [f"{b['name']}：" + ("不知道价钱，没算进来" if b["cost"]["cny"] is None else "不另外花钱" if b["cost"]["basis"] == "plan"
                              else f"约 ¥{money(b['cost']['cny'])}") for b in batch]
    need, got = sum(b["cost"]["cny"] or 0 for b in batch), savings(root, batch)
    out.append(f"这一批约 ¥{money(need)}；已经花了约 ¥{money(book['spent'])}" +
               (f"，上限 ¥{money(cap)}，{'放得下' if book['spent'] + need <= cap + 0.005 else '放不下'}" if cap else "，没有设上限"))
    out += ["可以省：" + line for line in got["lines"]]
    if got["blank"]:
        out.append(f"没写 need（成片里用几秒），算不出能不能省：{'、'.join(got['blank'])}")
    for b in batch:
        out += ["先别提交：" + why for why in (pending(root, b["name"], b["job"]), b["cost"].get("cny") and stuck(root, b["name"], b["job"])) if why]
    out += ["提醒：" + line for line in advisories(root, batch)]
    return out


if __name__ == "__main__":
    raise SystemExit(main())
