#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""gen.py — 生成调用统一入口：任务按能力写，按本机配置的路由选供应商。必须点名任务。

用法：
  gen.py <proj> <jobs.json> <任务名>... [--dry-run] [--config PATH] [--env-file F] [--timeout 900]
  不点名任务 → 拒绝（不许一次跑完整个 jobs.json）。
  没有本机配置（~/.config/codetovideo/config.json）时使用默认路由。指定 --config 时请给已有文件。

jobs.json：{"<任务名>": {"kind": "<能力>", "prompt": "...", "provider": "可选，覆盖路由", ...}}（模板见 ../templates/jobs.json）
  能力：img.gen 文生图 · img.ref 参考图改图（refs[]）· vid.i2v 图生视频（first_frame）· vid.flf 首尾帧（first_frame+last_frame）
        vid.edit 改一段现成的视频（video 本地 mp4；只改圈里一处走 circle_edit.py，它会写好任务）
        vid.t2v 文生视频（mopass:seedance 可加 refs[] = reference_image 全模态参考，≤9 张，提示词用 @图片N；和首尾帧互斥）
        · aud.music 配乐 · aud.sfx 音效
  Seedance 2.5（mopass:seedance / ark:seedance 同一入口）还可写：reference_videos[{path|url,role?}]
        （本地路径经 upload_cmd 变公网地址，不许 data URL）· task=reference/edit/extend · target_video
        · draft=true（480p 样片）· from_draft=<样片任务号> · seed · region{box,frames?,say}
        · camera_lock:true；型号限制见 capabilities.json 的 seedance_models，校验不过发请求前拒。
  provider：适配器 id（如 openai:image、ark:seedance），或 codex-cli@<配置 hosts 里的主机>；不写就按路由。
  旧 kind 仍可用（别名）：image→img.gen+mopass:image；codex-image→img.gen/img.ref+codex-cli；
        seedance→vid.*+mopass:seedance；h3→vid.*+mopass:h3。
路由：provider 没写就按配置 routes.<能力> 的顺序，取第一个「key 齐、适配器已实现（tested/implemented）」的；
  只剩只有目录信息（catalog）的就停，说明要先照文档写适配器。适配器和各家请求格式见 providers/ 和 capabilities.json。
key 只从环境变量、配置 env_files、--env-file 读（只读进本进程，不打印、不写日志）；缺了就停，告诉你变量名和可选替代。
产物：<proj>/gen/<供应商目录>/<任务名>-<n>.<ext>（n 递增，从不覆盖）。
calls.jsonl：每次真实调用在 <proj>/gen/calls.jsonl 记一行事实（时间、任务名、能力、供应商、主机、模型、参数、task_id、
  状态、耗时、产物路径）；真实调用成功后往 ~/.config/codetovideo/verified.jsonl 追加一行（适配器、模型、能力、日期；
  不含 key 和 prompt）。
--resume：只按任务号查询并取回已创建的任务，绝不创建新任务；create 一拿到任务号就立刻写进 calls.jsonl。
  不支持续等的通道（图片、音乐等一次性返回的）在发出任何请求之前报错退出。
--dry-run：打印选哪个供应商、为什么，以及将执行的命令 / 请求（key 打码、图片 base64 截断）；不发请求、不写文件，
  也不执行 upload_cmd（本机参考视频地址先填 <上传后填：路径>，并列出真跑时会执行 upload_cmd 的文件）。
退出码：0 成功；1 调用失败 / 本地校验不过 / 缺 key / 路由不到；2 用法错（没点名任务、任务名不存在、指定配置不存在）。
"""
from __future__ import annotations

import argparse
import contextlib
try:
    import fcntl
except ImportError:
    raise SystemExit('这一版只支持 Mac。这台电脑是 Windows，暂时用不了。') from None
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from _env import (KEY_HELP, add_env_file_argument, child_env, load_env, note_task, resolve_env_files,  # noqa: E402
                  use_task_pair, withheld)
import budget  # noqa: E402
import precheck  # noqa: E402
import progress  # noqa: E402
from providers import REGISTRY, RESUME, resolve_handler, resolve_resume  # noqa: E402
from providers.mopass import AccessError, access_tag  # noqa: E402
from providers.common import (RUNNABLE, UNKNOWN_RECEIPT, Ctx, GenError, alternatives, append_verified, effective_status,  # noqa: E402
                              apply_custom_adapters, configured_model, env_status, expand_target, key_for, label, load_catalog, load_config,
                              local_path, missing_paths, mopass_origin, parse_route, plan_edit_window, probe_video_duration, read_verified,
                              sanitize_record_value, summarize_references, route_entries, verified_path,
                              valid_task_id, verified_record)

GEN_CAPS = ("img.gen", "img.ref", "vid.i2v", "vid.flf", "vid.t2v", "vid.edit", "aud.music", "aud.sfx", "aud.tts")
EXT = {"img": "png", "vid": "mp4", "aud": "mp3"}
MOPASS_IMAGE_NOTE = "mopass:image 路由一次只发一条（跨进程串行排队），别的路由并发不受影响。"


class RouteError(GenError):
    pass


@contextlib.contextmanager
def mopass_image_lock(cfg_path: Path):
    """mopass:image 一次只发一条：跨进程文件锁（别的路由不经过这把锁）。"""
    # Same inode across homes, config overrides and projects. Advisory flock on
    # the directory itself does not affect reads/writes to its contents.
    fd = os.open('/tmp', os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def record_access(ctx, aid, denied):
    path = ctx.proj / 'gen/.mopass-access.json'
    try:
        # Serialize updates from concurrent video jobs, publish atomically.
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            try:
                rows = json.loads(path.read_text())
            except (FileNotFoundError, ValueError):
                rows = {}
            rows = rows if isinstance(rows, dict) else {}
            rows[ctx.cap] = dict(tag=access_tag(aid, ctx.key), denied=denied, at=time.time_ns() // 1_000_000)
            tmp = path.with_suffix('.' + uuid.uuid4().hex)
            with tmp.open('x') as f:
                json.dump(rows, f)
            tmp.replace(path)
        finally:
            os.close(fd)
    except OSError:
        print('  提醒：片目录无法记录模型权限，已跳过。', file=sys.stderr)


# ------------------------------------------------------------------ 能力与别名
def vid_cap(job) -> str:
    return "vid.flf" if job.get("last_frame") else "vid.i2v" if job.get("first_frame") else "vid.t2v"


def codex_route(cfg) -> str:
    """旧 kind=codex-image：用配置里写的 codex-cli@主机（没有就本机）。"""
    for cap in ("img.gen", "img.ref"):
        for r in ((cfg or {}).get("routes") or {}).get(cap) or []:
            if parse_route(r)[0] == "codex-cli":
                return r
    return "codex-cli"


def resolve_kind(job, cfg) -> tuple[str, str | None, str | None]:
    """→ (能力, 别名带来的 provider, 旧 kind 名)。"""
    k = job.get("kind")
    if k == "image":
        return "img.gen", "mopass:image", k
    if k == "codex-image":
        return ("img.ref" if job.get("refs") else "img.gen"), codex_route(cfg), k
    if k == "seedance":
        return vid_cap(job), "mopass:seedance", k
    if k == "h3":
        return vid_cap(job), "mopass:h3", k
    if k in GEN_CAPS:
        return k, None, None
    raise GenError(f"kind={k!r} 不认识。按能力写：{', '.join(GEN_CAPS)}（旧名 image/codex-image/seedance/h3 也认）。")


def validate(name: str, job: dict, cap: str, proj: Path, dry: bool, ad=None) -> list[str]:
    """本地校验；返回提醒（dry-run 时把"真跑会停"的问题降为提醒）。"""
    prompt = (job.get("prompt") or "").strip()
    if not prompt:
        raise GenError(f"{name}: prompt 是空的。空 prompt 也会被受理成任务再失败，先写好 prompt。")
    warns = []
    if re.search(r"<[^<>]{1,40}>", prompt):
        warns.append(f"{name}: prompt 里还有模板占位 <…>，真跑前换成实际内容")
    if job.get("last_frame") and not job.get("first_frame"):
        raise GenError(f"{name}: 给了 last_frame 就要给 first_frame。")
    if cap == "vid.i2v" and not job.get("first_frame"):
        raise GenError(f"{name}: vid.i2v 要 first_frame（没有首帧用 vid.t2v）。")
    if cap == "vid.flf" and not (job.get("first_frame") and job.get("last_frame")):
        raise GenError(f"{name}: vid.flf 要 first_frame 和 last_frame。")
    bach = (ad or {}).get('protocol') == 'bach' or (ad or {}).get('id') == 'bach:video'
    if cap == "vid.edit" and not job.get("video") and not (bach and (job.get('reference_videos') or job.get('ref_videos'))):
        raise GenError(f"{name}: vid.edit 要 video（要改的那一镜，本地 mp4）。")
    if cap == "img.ref" and not (job.get("refs") or job.get("image")):
        raise GenError(f"{name}: img.ref 要 refs[]（参考图）。没有参考图用 img.gen。")
    def missing(value):
        if bach and (isinstance(value, dict) or str(value).startswith(('https://', 'http://'))):
            return False  # BACH checks path/url entries and uploads local media itself.
        return not local_path(proj, value).exists()

    for key in ("first_frame", "last_frame", "video"):
        if job.get(key) and missing(job[key]):
            warns.append(f"{name}: {key} 不存在 {local_path(proj, job[key])}")
    for r in (job.get("refs") or []) + ([job["image"]] if job.get("image") else []):
        if missing(r):
            warns.append(f"{name}: 参考图不存在 {local_path(proj, r)}")
    if warns and not dry:
        raise GenError("；".join(warns) + "。改好再跑。")
    return warns


# ------------------------------------------------------------------ 路由
def local_codex_ok() -> tuple[bool, str]:
    if not shutil.which("codex"):
        return False, "本机没有 codex 命令"
    try:
        r = subprocess.run(["codex", "login", "status"], env=child_env(), capture_output=True, text=True, timeout=20)
    except subprocess.TimeoutExpired:
        return False, "codex login status 超时"
    return (r.returncode == 0), ("本机 codex 已登录" if r.returncode == 0 else "本机 codex 没登录（codex login）")


def codex_ready(cfg, host, detected=None):
    """Reuse the doctor's read-only login verdict, before dispatch only."""
    if not host and detected is None:
        return local_codex_ok()
    # doctor imports the route planner; defer the reverse dependency until runtime.
    from doctor import detect, needs_ok
    if detected is None:
        if not (((cfg or {}).get('hosts') or {}).get(host) or {}).get('run'):
            return False, '没有配置远端执行命令'
        detected = detect(cfg, host)
    return needs_ok('codex_login', detected)


def usable(cat, cfg, env, aid: str, host: str | None, cap: str, codex_check=None) -> tuple[bool, str]:
    """只做配置和登录自检，不发生成请求。"""
    ad = cat["adapters"].get(aid)
    if not ad:
        return False, f"目录里没有 {aid}"
    if cap not in ad["caps"]:
        return False, f"{aid} 不覆盖 {cap}（它管 {', '.join(ad['caps'])}）"
    if ad["status"] == "catalog" or not resolve_handler(aid, ad):
        if ad["status"] in ("local", "manual"):
            return False, f"{aid} 是{'本地工具' if ad['status'] == 'local' else '人工渠道'}，gen.py 不经手：{ad.get('note', '')}"
        doc = ad.get("doc") or (cat["providers"][ad["provider"]].get("docs") or ["（目录里没有文档链接）"])[0]
        return False, f"{aid} 只有目录信息（catalog），还没写适配器：先照 {doc} 在 scripts/providers/ 写适配器并实测一次"
    if host and host not in ((cfg or {}).get("hosts") or {}):
        return False, f"配置 hosts 里没有 {host}"
    ok, have, miss = env_status(ad, env)
    if not ok:
        if ad["provider"] == "mopass" and not have and withheld(ad.get("env")):
            miss = "网关地址换过，原来的密钥不会自动发给新地址。请负责人在板子的「模型」里重新填一把，只改密钥文件不管用"
        return False, miss
    mp = missing_paths(ad)
    if mp:
        return False, f"缺少所需文件：{', '.join(mp)}"
    if ad.get("needs") == "codex_login":
        ok, why = codex_ready(cfg, host, codex_check(host) if codex_check else None)
        if not ok:
            return False, why
    return True, ""


def candidates(cat, cfg, env, cap, codex_check=None):
    """One ordered route plan for execution and preflight. Keep failures for diagnostics."""
    entries, source = route_entries(cat, cfg, cap)
    return ((aid, host, usable(cat, cfg, env, aid, host, cap, codex_check))
            for aid, host in entries), source


def describe(cat, aid, verified, cap) -> str:
    ad = cat["adapters"][aid]
    st = effective_status(ad, verified, cap)
    v = verified_record(ad, verified, cap)
    bits = [st]
    if v:
        bits.append(f"{v['date']} 实测 {v.get('model') or ''}".strip())
    elif st == "tested" and ad.get("tested_note"):
        bits.append(ad["tested_note"])
    return "，".join(bits)


def runnable(cat, aid) -> bool:
    ad = cat['adapters'].get(aid)
    return bool(ad and ad['status'] in RUNNABLE and resolve_handler(aid, ad))


def usable_now(cat, cfg, env, cap) -> list[str]:
    entries, _ = route_entries(cat, cfg, cap)
    return [label(a, h) for a, h in entries if usable(cat, cfg, env, a, h, cap)[0]]


def no_route_msg(cat, cfg, env, cap, tried: list[tuple[str, str]], forced: str | None = None) -> str:
    """一句话写缺什么，再列可选替代：先列现在就能用的（按路由），再列要配的（2–3 个）。"""
    shown = [(t, w) for t, w in tried if forced or runnable(cat, parse_route(t)[0])] or tried
    head = "；".join(f"{t} {w}" if w.startswith("缺") else f"{t}：{w}" for t, w in shown) or f"{cap} 没有供应商"
    lines = [head + "，可选替代："]
    if any(t.startswith('mopass:') and w.startswith('缺 ') for t, w in shown):
        action = {'img.gen': '出图', 'img.ref': '改图'}.get(cap, '出视频')
        lines.insert(0, f'还没有填 Mopass {action}密钥。请点板子左下角「模型」填入密钥。')
    now = usable_now(cat, cfg, env, cap) if forced else []
    if now:
        lines.append(f"  - 现在就能用：{'、'.join(now)}（去掉任务里的 provider 就按路由走它）")
    skip = {parse_route(t)[0] for t, _ in shown} | {parse_route(x)[0] for x in now}
    alts = [a for a in alternatives(cat, cap, env, n=8) if a["id"] not in skip][:3]
    for a in alts:
        need = ("配 " + " 或 ".join(a["env"])) if a["env"] else (a.get("install") or "装好本地工具")
        where = f"（去 {a['key_url']} 拿）" if a.get("key_url") and a["env"] else ""
        lines.append(f"  - {a['id']}：{need}{where}；适配器 {a['status']}")
    if not now and not alts:
        lines.append("  - 目录里没有别的供应商；看 capabilities.json 自己加")
    lines.append(f"  配好后重跑 doctor.py --init（或手改配置 routes.{cap}），也可以在任务里写 provider。")
    lines.append("  这是这台机器的配置问题：把上面几行原样告诉用户，这一步先停。不要自己排查登录、换别的工具硬做，也不要为此申请更大的权限。")
    return "\n".join(lines)


def pick(cat, cfg, env, cap, forced: str | None, verified) -> tuple[str, str | None, str]:
    """→ (适配器 id, 主机, 选它的理由)。选不到抛 RouteError（消息里写缺什么、可选替代）。"""
    if forced:
        t, host = parse_route(forced)
        ids = expand_target(cat, t, cap)
        if not ids:
            raise RouteError(f"provider={forced!r} 不认识或不覆盖 {cap}。" + no_route_msg(cat, cfg, env, cap, [], forced))
        tried = []
        for aid in ids:
            ok, why = usable(cat, cfg, env, aid, host, cap)
            if ok:
                return aid, host, f"任务里指定 provider={forced}；{describe(cat, aid, verified, cap)}"
            tried.append((label(aid, host), why))
        raise RouteError(no_route_msg(cat, cfg, env, cap, tried, forced))
    entries, src = candidates(cat, cfg, env, cap)
    tried = []
    for i, (aid, host, (ok, why)) in enumerate(entries, 1):
        if ok:
            sk = [(t, w) for t, w in tried if runnable(cat, parse_route(t)[0])]
            skipped = "；跳过 " + "、".join(f"{t}（{w}）" for t, w in sk) if sk else ""
            return aid, host, f"{src} 第 {i} 项；{describe(cat, aid, verified, cap)}{skipped}"
        tried.append((label(aid, host), why))
    raise RouteError(f"按{src}一个都用不了：" + no_route_msg(cat, cfg, env, cap, tried))


# ------------------------------------------------------------------ 杂项
def next_out(proj: Path, sub: str, name: str, ext: str, create: bool = True) -> Path:
    if not name.strip() or name in ('.', '..') or re.search(r'[/\\:\x00-\x1f]', name):
        raise GenError('任务名不能是路径，请只写名称。')
    d = proj / "gen" / sub
    if not d.resolve().is_relative_to(proj.resolve()):
        raise GenError('输出目录不在当前片目录内，请检查生成目录的链接。')
    if create:
        d.mkdir(parents=True, exist_ok=True)
    pat = re.compile(rf"^{re.escape(name)}-(\d+)\.")
    used = [int(m.group(1)) for f in d.iterdir() if (m := pat.match(f.name))] if d.exists() else []
    n = max(used, default=0) + 1
    if not create:
        return d / f"{name}-{n}.{ext}"
    # 同一任务并行跑多份（多 seed）时，先用 O_EXCL 占住编号，避免几份写进同一个文件互相覆盖。
    while True:
        out = d / f"{name}-{n}.{ext}"
        try:
            os.close(os.open(out.with_name(out.name + ".lock"), os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        except FileExistsError:
            n += 1
            continue
        if out.exists() or out.is_symlink():
            n += 1
            continue
        return out


def save_call(proj: Path, rec: dict):
    """calls.jsonl 一行一次调用；同 call_id 覆盖原行（任务号拿到就落盘，结束时改最终状态）。"""
    p = proj / "gen" / "calls.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    cid = rec.get("call_id")
    with open(p, "a+", encoding="utf-8") as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        try:
            f.seek(0)
            out, found = [], False
            for line in f.read().splitlines():
                if line.strip() and cid is not None:
                    try:
                        old = json.loads(line)
                    except json.JSONDecodeError:
                        old = None
                    if old and old.get("call_id") == cid:
                        merged = {"ts": old.get("ts") or time.strftime("%Y-%m-%dT%H:%M:%S%z"), **rec}
                        out.append(json.dumps(merged, ensure_ascii=False, default=str))
                        found = True
                        continue
                out.append(line)
            if not found:
                merged = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **rec}
                out.append(json.dumps(merged, ensure_ascii=False, default=str))
            f.seek(0)
            f.truncate()
            f.write("\n".join(out) + ("\n" if out else ""))
            f.flush()
            os.fsync(f.fileno())
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def log_call(proj: Path, rec: dict):
    save_call(proj, {"call_id": rec.get("call_id") or uuid.uuid4().hex, **rec})


def unsupported_resume_msg(cat: dict, ad: dict, task_id: str) -> str:
    p = cat["providers"].get(ad.get("provider"), {})
    docs = ad.get("docs") or p.get("docs") or []
    name = p.get("name") or ad.get("provider") or ad.get("id") or "供应商"
    where = f"{name}（{docs[0]}）" if docs else f"{name} 控制台"
    return f"这个通道不支持接着等，任务号 {task_id} 请到 {where} 查；没有重发。"


# ------------------------------------------------------------------ main
def main() -> int:
    ap = argparse.ArgumentParser(description="生成统一入口：按能力路由、点名任务、记 calls.jsonl。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter,
                                 epilog=__doc__ + KEY_HELP + "\n" + MOPASS_IMAGE_NOTE + "\n")
    ap.add_argument("proj")
    ap.add_argument("jobs")
    ap.add_argument("names", nargs="*", help="要跑的任务名（必须点名）")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--config", help="本机配置路径（默认 ~/.config/codetovideo/config.json；项目里 ctv.json 覆盖）")
    add_env_file_argument(ap)
    ap.add_argument("--timeout", type=float, default=900, help="单个任务最多等几秒")
    ap.add_argument("--together", action="store_true",
                    help="点名的几条一起拍，全回来才结束，并把每条抽 6 格拼成一张图。等的时候不用反复来看")
    ap.add_argument("--as-is", metavar="理由", help="看过省钱的提醒，这一批有理由照原样拍")
    ap.add_argument("--reserved", metavar="CALL_ID", help=argparse.SUPPRESS)      # --together 自己用：这一条已经占好位
    ap.add_argument("--resume", metavar="TASK_ID", help="超时后接着等这个已创建的任务（只点名一个任务；不重发）")
    a = ap.parse_intermixed_args()
    sys.stdout.reconfigure(line_buffering=True)

    resuming = a.resume is not None
    missing_id = ('没有拿到上次的任务号，这次什么都没提交。先别重新生成；请在片目录 gen/calls.jsonl '
                  '找到上次对应任务（task）的 task_id，找不到就先问用户是否重新生成，因为可能已经扣过一次。')
    if resuming and not valid_task_id(a.resume):
        print(missing_id, file=sys.stderr)
        return 2
    if len(set(a.names)) != len(a.names):
        print('任务名重复，这次什么都没提交。请把每个任务名只写一次。', file=sys.stderr)
        return 2
    if resuming and len(a.names) != 1:
        print('错误：--resume 只能配一个任务名', file=sys.stderr)
        return 2

    proj = Path(a.proj).expanduser().resolve()
    if not (proj / 'gen').resolve().is_relative_to(proj):
        print('错误：生成目录指向了片目录以外，已停止。', file=sys.stderr)
        return 2
    jobs_path = Path(a.jobs).expanduser().resolve()
    try:
        jobs = json.loads(jobs_path.read_text())
    except (OSError, json.JSONDecodeError) as e:
        print(f"错误：读不了任务文件 {a.jobs}：{e}", file=sys.stderr)
        return 2
    jobs = {k: v for k, v in jobs.items() if not k.startswith("_")}
    if not a.names:
        print(f"错误：必须点名要跑的任务，不许一次跑完整个 jobs.json。可选：{', '.join(jobs)}\n"
              f"  例：gen.py {a.proj} {a.jobs} {next(iter(jobs), '<任务名>')} --dry-run", file=sys.stderr)
        return 2
    unknown = [n for n in a.names if n not in jobs]
    if unknown:
        print(f"错误：jobs.json 里没有 {', '.join(unknown)}。可选：{', '.join(jobs)}", file=sys.stderr)
        return 2
    cfg, cfg_path, cfg_src = load_config(a.config, proj)
    if a.config and not cfg_path.is_file():
        print(f"错误：指定的配置文件不存在（{cfg_path}）。请检查 --config 路径，或去掉它使用默认配置。", file=sys.stderr)
        return 2
    if cfg is None:
        if cfg_src:
            print(f"错误：配置 {cfg_path} 应为 JSON 对象。", file=sys.stderr)
            return 2
        cfg, cfg_src = {'routes': {}}, ['未设本机配置，使用默认路由']
    try:
        cat = apply_custom_adapters(load_catalog(), cfg)
    except GenError as e:
        print(f'错误：{e}', file=sys.stderr)
        return 2
    verified = read_verified(verified_path(cfg_path))
    held = {}
    env, files = load_env(cfg, a.env_file, held=held)
    pairs = verified_path(cfg_path).with_name("gateway-tasks.jsonl")
    if resuming and not use_task_pair(pairs, a.resume, env, held, mopass_origin()):
        print("这个任务是在原来的网关地址上创建的，那边的密钥这台电脑上找不到了，所以没去查，也没提交任何东西。"
              "请负责人在板子的「模型」里换回原来的地址、填上那边的密钥，再接着等；别重新生成。", file=sys.stderr)
        return 2
    missing_files = [f for f, ok in files if not ok]
    print(f"配置：{' + '.join(cfg_src)}" + (f"；env 文件不存在：{', '.join(missing_files)}" if missing_files else ""))
    root = budget.root_of(proj)
    lock_root = precheck.root_of(proj, root)
    batch = price_with({n: jobs[n] for n in a.names}, cat, cfg, env, verified, proj)
    if not resuming:
        for b in batch:
            b['proj'] = proj                # 首帧相对任务目录；确认记录在片目录
        if a.dry_run:
            for line in precheck.summary(lock_root, batch):
                print('  拍前检查：' + line)
        else:
            try:
                precheck.gate(lock_root, batch, as_is=a.as_is)  # --together 子进程也复核，尚未占预算
            except precheck.Stop as e:
                print(f'  没有提交：{e}', file=sys.stderr)
                return 1
        if any(b['job'] != jobs[b['name']] for b in batch):
            # 补进参考图后，出图能力/路由可能变化。按真正要提交的任务计价和占位。
            jobs.update({b['name']: b['job'] for b in batch})
            batch = price_with({n: jobs[n] for n in a.names}, cat, cfg, env, verified, proj)
    costs, ids = {b["name"]: b["cost"] for b in batch}, {n: uuid.uuid4().hex for n in a.names}
    if a.reserved:
        ids = {a.names[0]: a.reserved}
    elif a.dry_run:
        for line in budget.summary(root, batch, budget.ledger(root), budget.cap_of(root)):
            print("  花费：" + line)
    elif not resuming:
        try:
            with budget.held(root):                       # 看账和占位在一把锁里：几条命令一起跑也不会一起越过上限
                budget.gate(root, batch, a.as_is)
                for b in batch:
                    if b["cost"].get("cny"):
                        save_call(proj, dict(call_id=ids[b["name"]], task=b["name"], cap=b["cap"], adapter=b["aid"], model=b["model"],
                                             status="reserved", cost=b["cost"], **({"as_is": a.as_is} if a.as_is else {})))
        except budget.Stop as e:
            print(f"  没有提交：{e}", file=sys.stderr)
            return 1
    try:
        if a.together and len(a.names) > 1 and not a.dry_run and not resuming:
            return run_together(a, proj, ids)
        return run_names(a, proj, jobs_path, jobs, cfg, cfg_path, cat, env, pairs, verified, resuming, missing_id, costs, ids, lock_root)
    finally:
        if not a.dry_run:
            release(proj, ids)
            budget.note_spend(root)


def price_with(jobs: dict, cat, cfg, env, verified, proj: Path) -> list[dict]:
    """每条走哪家、要多少钱。路由不到的这里不报，真跑时那一条自己会说清楚。"""
    out = []
    for name, job in jobs.items():
        cap = aid = model = None
        try:
            cap, alias, _ = resolve_kind(job, cfg)
            aid, _, _ = pick(cat, cfg, env, cap, job.get("provider") or alias, verified)
            ad = cat['adapters'][aid]
            model = configured_model(cfg, aid, ad, job)
            estimate_job = job
            if aid == 'ark:seedance' and not job.get('resolution') and not job.get('draft'):
                # Ark explicitly sends a resolution; unlike Mopass it does not use the catalog's 720p price default.
                from providers.ark import default_resolution
                estimate_job = dict(job, resolution=default_resolution(model, cat, cfg))
            cost = budget.estimate(estimate_job, aid, model, proj)
        except GenError:
            cost = {"cny": None, "tokens": None, "basis": "unknown"}
        short = None
        if str(aid).endswith(":seedance") and not any(job.get(k) for k in ("reference_videos", "task", "draft", "from_draft", "region")):
            try:
                short = "mopass:happywan" if usable(cat, cfg, env, "mopass:happywan", None, cap)[0] else None
            except GenError:
                pass
        out.append({"name": name, "job": job, "cap": cap, "aid": aid, "model": model, "cost": cost, "short": short})
    return out


def price_batch(proj: Path, jobs: dict, config: str | None = None) -> list[dict]:
    """给 budget.py plan 用：同一套路由、同一本价目。"""
    cfg, cfg_path, _ = load_config(config, proj)
    cfg = cfg if cfg is not None else {'routes': {}}
    env, _ = load_env(cfg, None, held={})
    return price_with(jobs, apply_custom_adapters(load_catalog(), cfg), cfg, env, read_verified(verified_path(cfg_path)), proj)


def release(proj: Path, ids: dict):
    """占了位、最后没走到提交的，放掉。"""
    for rec in budget.calls(proj):
        if rec.get("call_id") in ids.values() and rec.get("status") == "reserved":
            save_call(proj, {**rec, "status": "failed", "maybe_billed": False})


def run_together(a, proj: Path, ids: dict) -> int:
    """每条一个子进程，同时最多 6 条；导演只等这一条命令，回来看一张图。"""
    from concurrent.futures import ThreadPoolExecutor

    def one(name):
        cmd = [sys.executable, str(HERE / "gen.py"), str(proj), str(Path(a.jobs).expanduser().resolve()), name,
               "--timeout", str(a.timeout), "--reserved", ids[name]]
        cmd += ["--config", a.config] if a.config else []
        for f in a.env_file or []:
            cmd += ["--env-file", f]
        r = subprocess.run(cmd, capture_output=True, text=True)
        print(f"== {name}：{'好了' if r.returncode == 0 else '没成'}", flush=True)
        if r.returncode:
            print("  " + (r.stderr.strip() or r.stdout.strip())[-1200:].replace("\n", "\n  "), file=sys.stderr, flush=True)
        return r.returncode

    with ThreadPoolExecutor(6) as pool:
        codes = list(pool.map(one, a.names))
    done = {r.get("call_id"): r.get("output") for r in budget.calls(proj) if r.get("status") == "ok"}
    clips = [(n, done[ids[n]]) for n in a.names if done.get(ids[n])]
    for n, f in clips:
        print(f"  {n} → {f}")
    for sheet, names in strips(proj, [c for c in clips if str(c[1]).endswith(".mp4")]):
        print(f"  拼图：{sheet}（从上到下：{'、'.join(names)}；每条从头到尾 6 格）")
    return max(codes, default=0)


def strips(proj: Path, clips: list) -> list:
    """每条抽 6 格排一行，6 条一张图。看一张图顶逐条看几十张。拼不成就不拼，素材都在。"""
    out, folder = [], proj / "gen" / "_look"
    for i in range(0, len(clips), 6):
        part, stamp = clips[i:i + 6], time.strftime("%m%d-%H%M%S")
        folder.mkdir(parents=True, exist_ok=True)
        sheet = folder / f"{stamp}-{uuid.uuid4().hex[:4]}.jpg"
        args, graph = [], []
        for k, (_, f) in enumerate(part):
            args += ["-i", str(f)]
            try:
                secs = max(0.2, probe_video_duration(Path(f)))
            except GenError:
                secs = 4.0
            graph.append(f"[{k}:v]fps={6 / secs:.4f}:round=down:start_time=0,scale=180:320:force_original_aspect_ratio=decrease,pad=180:320:(ow-iw)/2:(oh-ih)/2,"
                         f"tpad=stop=5:stop_mode=clone,trim=end_frame=6,setpts=N/TB,tile=6x1[r{k}]")
        graph.append("".join(f"[r{k}]" for k in range(len(part))) + (f"vstack=inputs={len(part)}[o]" if len(part) > 1 else "null[o]"))
        try:
            r = subprocess.run([shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg", "-v", "error", "-y", *args, "-filter_complex", ";".join(graph),
                                "-map", "[o]", "-frames:v", "1", "-q:v", "4", str(sheet)], capture_output=True, text=True, timeout=180)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0 and sheet.exists():
            out.append((sheet, [n for n, _ in part]))
    return out


def run_names(a, proj, jobs_path, jobs, cfg, cfg_path, cat, env, pairs, verified, resuming, missing_id, costs, ids, lock_root) -> int:
    rc = 0
    for name in a.names:
        job = jobs[name]
        t0 = time.time()
        call_id, cost, billed = ids[name], costs[name], False
        out, task_id, status = None, a.resume, "?"
        cap, aid, host, alias, model = job.get("kind"), None, None, None, None
        ctx = None
        params = {k: (v if k == "prompt" else sanitize_record_value(v))
                  for k, v in job.items() if k != "kind"}
        deps = job.get('built_from_assets')
        job = {k: v for k, v in job.items() if k not in budget.PLAN_FIELDS and k not in precheck.PLAN_FIELDS}
        print(f"== {name}（{job.get('kind')}）{'[dry-run]' if a.dry_run else ''}")
        try:
            cap, alias_provider, alias = resolve_kind(job, cfg)
            if alias:
                print(f"  旧 kind={alias} → 能力 {cap}，供应商 {alias_provider}")
            forced = job.get("provider") or alias_provider
            try:
                aid, host, why = pick(cat, cfg, env, cap, forced, verified)
            except RouteError as e:
                if not a.dry_run:
                    raise
                status = "unroutable"
                rc = rc or 1
                print("  路由不到（真跑会停）：" + str(e).replace("\n", "\n  "))
                continue
            ad = cat["adapters"][aid]
            for w in validate(name, job, cap, proj, a.dry_run, ad):
                print(f"  提醒：{w}（dry-run 继续；真跑会停）")
            print(f"  供应商：{label(aid, host)}　理由：{why}")
            keyname, key = key_for(ad, env)
            if resuming and not valid_task_id(a.resume, key):
                print(missing_id, file=sys.stderr)
                return 2
            handler = resolve_resume(aid, ad) if resuming else resolve_handler(aid, ad)
            if resuming and not handler:
                raise GenError(unsupported_resume_msg(cat, ad, a.resume))
            if keyname:
                print(f"  key：{keyname}=***（已找到，不打印）")
            if ad.get("provider") == "mopass" and ad.get("note"):
                print(f"  注意：{ad['note']}")
            if aid == "mopass:image" and cap != 'img.ref' and (job.get("refs") or job.get("image")):
                raise GenError(f"{name}: 要带参考图，请把 kind 改为 img.ref。")
            out = next_out(proj, ad.get("outdir", aid.replace(":", "-")), name, EXT[cap.split(".")[0]], create=not a.dry_run)
            model = configured_model(cfg, aid, ad, job)

            def record_created(tid):
                meta = dict(getattr(ctx, "meta", {}) or {}) if ctx is not None else {}
                draft_flag = bool(job.get("draft")) if "draft" in job else bool(meta.get("draft"))
                from_draft_val = job.get("from_draft") or meta.get("from_draft")
                rec = dict(call_id=call_id, task=name, cap=cap, alias=alias, adapter=aid,
                           host=host, model=model, params=params, prompt=job.get("prompt"),
                           prompt_sent=meta.get("prompt_sent"),
                           references=summarize_references(job, proj),
                           seed_requested=(job.get("seed") if "seed" in job else meta.get("seed_requested")),
                           seed_returned=None, task_id=tid,
                           draft_id=(from_draft_val if from_draft_val else (tid if draft_flag else None)),
                           draft_task_id=(from_draft_val if from_draft_val else (tid if draft_flag else None)),
                           from_draft=from_draft_val, draft=draft_flag,
                           duration=meta.get("duration", job.get("duration")),
                           status="created", cost=cost, seconds=round(time.time() - t0, 1),
                           output=None, **({"resumed": True} if resuming else {}))
                save_call(proj, rec)
                if ad["provider"] == "mopass":
                    try:
                        note_task(pairs, tid, mopass_origin(), key)
                    except OSError:
                        print("  提醒：没能记下这个任务用的是哪个网关地址。拿到片子之前先别换地址。", file=sys.stderr)

            ctx = Ctx(proj=proj, out=out, keyname=keyname, key=key, timeout=a.timeout, dry=a.dry_run,
                      host_name=host, host=((cfg.get("hosts") or {}).get(host) if host else None), name=name, cap=cap,
                      adapter=ad, catalog=cat, resume=a.resume, jobs=str(jobs_path),
                      config_arg=str(Path(a.config).expanduser().resolve()) if a.config else None,
                      env_files=[str(Path(f).expanduser().resolve()) for f in resolve_env_files(cfg, a.env_file)],
                      task_id=a.resume, config=cfg,
                      on_task_id=record_created)
            plan_fn, run_fn = handler
            for line in plan_fn(job, ctx):
                print("  " + line)
            if a.dry_run:
                status = "dry-run"
                continue
            progress.start(proj, cap, a.timeout)                                    # 板子上的「刚才：在出一段视频」
            with mopass_image_lock(cfg_path) if aid == 'mopass:image' else contextlib.nullcontext():
                # 同批前一镜和跨进程排队可能耗时很久；外发前再确认没有换卡、改图或新增私密标记。
                if not resuming:
                    check = dict(name=name, job=jobs[name], cap=cap, cost=cost, proj=proj)
                    try:
                        precheck.gate(lock_root, [check], as_is=a.as_is)
                    except precheck.Stop as e:
                        raise GenError(f'没有提交：{e}') from e
                    if check['job'] != jobs[name]:
                        raise GenError('排队时定稿信息变了，请重新核对后再拍。')
                res = run_fn(job, ctx) or {}
            ctx.result = res
            out = Path(res.get("output") or out)
            task_id = res.get("task_id") or task_id
            model = res.get("model") or model
            if not out.exists():
                raise GenError(f"调用成功但没有产物 {out}", sent=True)
            status = "ok"
            print(f"  产物：{out}")
            if cap.startswith('img.') and deps and not resuming:
                try:
                    precheck.record_still(lock_root, out, deps)
                except (OSError, precheck.Stop) as e:
                    rc = 1  # 付费产物仍成功入账；不能让后续步骤以为已经登记成功。
                    print(f'  图片已保存，别重发。首帧来源登记失败，请先核对：{e}', file=sys.stderr)
            if ad['provider'] == 'mopass':
                record_access(ctx, aid, False)
            try:
                append_verified(verified_path(cfg_path), aid, ad["provider"], model, cap, host)
            except OSError:
                print('  提醒：无法写入本机验证记录，已跳过。产物已保存。', file=sys.stderr)
        except GenError as e:
            status = "failed"
            rc = rc or 1
            if ctx is not None and getattr(ctx, "task_id", None):
                task_id = ctx.task_id
            if ctx is not None:
                ctx.result = {}
            msg = str(e)
            billed = not e.final and bool(task_id or UNKNOWN_RECEIPT in msg)        # 被拒的（余额不足、参数不对）没建成任务，不算钱
            if isinstance(e, AccessError):
                if e.denied and ctx is not None:
                    record_access(ctx, aid, True)
                if task_id:
                    msg += f' 已有任务 {task_id}，恢复权限后请续等，不要重发。'
            elif aid == "mopass:image" and "一次只发一条" not in msg:
                msg += f"\n  提示：{MOPASS_IMAGE_NOTE}"
            elif task_id and ctx is not None and '下载' in msg and '--resume' not in msg:
                msg += f' 已有任务 {task_id}，可续等重新下载，不要重新创建：{ctx.resume_command(task_id)}'
            print(f"  失败：{msg}", file=sys.stderr)
        except subprocess.TimeoutExpired:
            status, billed = "failed", True
            rc = rc or 1
            if ctx is not None and getattr(ctx, "task_id", None):
                task_id = ctx.task_id
            if ctx is not None:
                ctx.result = {}
            if task_id and ctx is not None:
                print(f"  失败：超时 {a.timeout:.0f}s。任务 {task_id} 可能还在跑，别重发；"
                      f"接着等：{ctx.resume_command(task_id)}", file=sys.stderr)
            else:
                print(f"  失败：超时 {a.timeout:.0f}s。任务可能还在跑，别重发；查 calls.jsonl 里的 task_id。",
                      file=sys.stderr)
        finally:
            if status not in ("?", "dry-run", "unroutable") and not a.dry_run:      # calls.jsonl 只记真调用
                progress.done(proj, cap, status)
                if ctx is not None and getattr(ctx, "task_id", None):
                    task_id = ctx.task_id
                meta = dict(getattr(ctx, "meta", {}) or {}) if ctx is not None else {}
                res = dict(getattr(ctx, "result", {}) or {}) if ctx is not None else {}
                model_now = res.get("model") or meta.get("model") or model
                draft_flag = bool(job.get("draft")) if "draft" in job else bool(meta.get("draft"))
                from_draft_val = job.get("from_draft") or meta.get("from_draft")
                dur_now = meta.get("duration")
                if dur_now is None:
                    dur_now = job.get("duration")
                rec = dict(call_id=call_id, task=name, cap=cap, alias=alias, adapter=aid, host=host,
                           model=model_now, params=params, prompt=job.get("prompt"),
                           prompt_sent=meta.get("prompt_sent"),
                           references=summarize_references(job, proj),
                           seed_requested=(job.get("seed") if "seed" in job else meta.get("seed_requested")),
                           seed_returned=res.get("seed", meta.get("seed_returned")),
                           task_id=task_id,
                           draft_id=(from_draft_val if from_draft_val else (task_id if draft_flag else None)),
                           draft_task_id=(from_draft_val if from_draft_val else (task_id if draft_flag else None)),
                           from_draft=from_draft_val, draft=draft_flag, duration=dur_now,
                           status=status, seconds=round(time.time() - t0, 1),
                           output=str(out) if out and status == "ok" else None)
                rec["cost"] = budget.settle(cost, res.get("tokens"))
                if status == "failed":
                    rec["maybe_billed"] = bool(billed)
                if a.as_is:
                    rec["as_is"] = a.as_is
                if res.get("duration_returned") is not None:
                    rec["duration_returned"] = res["duration_returned"]
                if resuming:
                    rec["resumed"] = True
                save_call(proj, rec)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
