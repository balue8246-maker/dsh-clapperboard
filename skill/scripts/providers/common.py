"""CodeToVideo 调用层公共部分：能力目录、每台机器的配置、key、路由、实测记录。

doctor.py 和 gen.py 都用它。只用标准库。
规矩：
- key 只从环境变量和配置里列出的 env 文件读；任何输出只写变量名和「有/没有」，不写值。
- 免费探测只走 capabilities.json 里写死的 GET（free_get 会拒绝其他方法和白名单外的 URL）。
"""
from __future__ import annotations

import base64
import copy
import hashlib
import ipaddress
import json
import math
import os
import re
import shlex
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from datetime import date
from http.client import HTTPException
from pathlib import Path
from urllib.parse import quote, urlsplit

from _env import child_env, gateway, load_env, read_env_file  # noqa: F401  doctor.py / gen.py 共用同一套解析

SCRIPTS = Path(__file__).resolve().parent.parent
CATALOG_PATH = SCRIPTS / "capabilities.json"
CONFIG_DIR = Path("~/.config/codetovideo").expanduser()
CONFIG_PATH = CONFIG_DIR / "config.json"
STATUS_RANK = {"tested": 0, "implemented": 1, "local": 2, "manual": 3, "catalog": 4}
RUNNABLE = ("tested", "implemented")          # gen.py 能直接调的状态


class GenError(Exception):
    def __init__(self, msg, sent=False, final=False):
        super().__init__(msg)
        self.sent = sent          # 请求是否已经发出（发出了就别直接重发，先按 task_id 查）
        self.final = final        # 供应商说这个任务没做成：不收费，也不会再有结果


def mopass_setup() -> str:
    """没有能用的地址时说什么。启动环境里设错了的，板子上填不了，不能叫人去那里填。"""
    if gateway()[1] == 'env':
        return '启动应用时设的网关地址不能用。改好或去掉 MOPASS_BASE_URL，再重开应用。'
    return '还差 Mopass 的网关地址。请负责人在板子的「模型」里填，填好马上能用。'


def mopass_origin() -> str | None:
    """Where the keys go: the process environment, else the address the owner confirmed on the board. Never project data or merged env files."""
    value = gateway()[0]
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?/?', value):
        return None
    try:
        parts = urlsplit(value)
        if parts.port == 0 or not parts.hostname or len(parts.hostname) > 253:
            return None
        if not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label)
                   for label in parts.hostname.split('.')):
            return None
    except ValueError:
        return None
    return value.rstrip('/')


def mopass_base() -> str:
    base = mopass_origin()
    if not base:
        raise GenError(mopass_setup())
    return base


# ------------------------------------------------------------------ 目录
def load_catalog(path: Path = CATALOG_PATH) -> dict:
    cat = json.loads(Path(path).read_text())
    adapters = {}
    for pid, p in cat["providers"].items():
        pr = p.get("probe")
        if pr is not None and str(pr.get("method", "")).upper() != "GET":
            raise SystemExit(f"capabilities.json：{pid}.probe 不是 GET。探测只许免费 GET，改目录。")
        for aid, a in p.get("adapters", {}).items():
            if aid in adapters:
                raise SystemExit(f"capabilities.json：适配器 id 重复 {aid}")
            adapters[aid] = dict(a, id=aid, provider=pid)
    cat["adapters"] = adapters
    return cat


def configured_model(cfg: dict | None, aid: str | None, ad: dict | None, job: dict | None = None) -> str | None:
    models = (cfg or {}).get('models') or {}
    if not isinstance(models, dict):
        raise GenError('models 必须是适配器 ID 到型号的对象。')
    for value in ((job or {}).get('model'), models.get(aid)):
        if isinstance(value, str) and value.strip():
            return value.strip()
    return (ad or {}).get('model')


VIDEO_PROTOCOLS = {'ark': 'ark:seedance', 'dashscope': 'dashscope:happywan', 'bach': 'bach:video', 'h3': 'mopass:h3'}


def _custom_base(url, aid):
    # Check the raw text too: urlsplit strips some controls and drops empty queries/fragments.
    try:
        if not isinstance(url, str) or not re.fullmatch(
                r'https://(?:[A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~-]+)*/?', url):
            raise ValueError
        parts = urlsplit(url)
        if parts.port == 0 or any(seg in ('.', '..') for seg in parts.path.split('/')):
            raise ValueError
        _check_media_url(url)
    except (ValueError, OSError, GenError):
        raise GenError(f'custom_adapters.{aid}.base_url 需要公网 HTTPS 地址或路径前缀，不可含账号、参数或片段。') from None
    return url.rstrip('/')


def apply_custom_adapters(cat: dict, cfg: dict | None) -> dict:
    """Only register data, never import code or install a new probe from config."""
    if not isinstance((cfg or {}).get('models', {}), dict):
        raise GenError('models 必须是适配器 ID 到型号的对象。')
    entries = (cfg or {}).get('custom_adapters', {})
    if not isinstance(entries, dict):
        raise GenError('custom_adapters 必须是适配器 ID 到配置的对象。')
    for aid, spec in entries.items():
        if not isinstance(aid, str) or not re.fullmatch(r'[A-Za-z0-9._:-]+', aid):
            raise GenError('custom_adapters 的 ID 只接受字母、数字、点、下划线、冒号和连字符。')
        prefix = f'custom_adapters.{aid}'
        if aid in cat['adapters'] or aid in cat['providers']:
            raise GenError(f'{prefix} 与已有适配器或供应商 ID 冲突。')
        if not isinstance(spec, dict) or spec.get('protocol') not in tuple(VIDEO_PROTOCOLS):
            raise GenError(f'{prefix}.protocol 必须是 ark、dashscope、bach 或 h3。')
        protocol = spec['protocol']
        template = cat['adapters'][VIDEO_PROTOCOLS[protocol]]
        base = _custom_base(spec['base_url'], aid) if 'base_url' in spec else None
        if base and 'env' not in spec:
            raise GenError(f'{prefix} 指定 base_url 时必须指定 env；免密服务写 []。')
        env = spec.get('env', ['BACH_API_KEY'] if protocol == 'bach' else ['MOPASS_VIDEO_AUTH', 'MOPASS_API_KEY'])
        if not isinstance(env, list) or not all(isinstance(n, str) and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', n) for n in env):
            raise GenError(f'{prefix}.env 必须是环境变量名列表。')
        mopass = not base and any(n.startswith('MOPASS_') for n in env)
        if protocol == 'h3' and not (base or mopass):
            raise GenError(f'{prefix} 非 Mopass H3 需要 base_url。')
        pid = 'mopass' if mopass else 'custom:' + aid
        allowed = ['vid.i2v', 'vid.flf', 'vid.t2v'] + (['vid.edit'] if protocol in ('dashscope', 'bach') else [])
        caps = spec.get('caps', allowed)
        if not isinstance(caps, list) or not caps or not all(c in allowed and c in cat['capabilities'] for c in caps):
            raise GenError(f'{prefix}.caps 需要从 {", ".join(allowed)} 中选择。')
        model = spec.get('model', template['model'])
        presets = spec.get('presets', [])
        name = spec.get('label') or spec.get('name') or aid
        if not isinstance(presets, list) or not all(isinstance(s, str) and s.strip() for s in [name, model, *presets]):
            raise GenError(f'{prefix} 的 label、model 和 presets 列表项必须是非空字符串。')
        folder = spec.get('outdir', aid.replace(':', '-'))
        if not isinstance(folder, str) or not re.fullmatch(r'[A-Za-z0-9._-]+', folder) or folder in ('.', '..'):
            raise GenError(f'{prefix}.outdir 必须是单个安全的目录名。')
        ad = dict(id=aid, provider=pid, protocol=protocol, custom=True, status='implemented',
                  model=model.strip(), presets=presets, label=name, caps=caps, env=env, outdir=folder)
        if base:
            ad['base_url'] = base
        if not mopass:
            cat['providers'][pid] = dict(name=name, short=name, probe=None, adapters={},
                                         base=base or cat['providers'][template['provider']].get('base'))
        cat['providers'][pid]['adapters'][aid] = ad
        cat['adapters'][aid] = ad
    return cat


def probe_whitelist(cat: dict) -> set[str]:
    urls = {p['probe']['url'] for pid, p in cat['providers'].items() if pid != 'mopass' and p.get('probe')}
    if (base := mopass_origin()) and cat['providers'].get('mopass', {}).get('probe'):
        urls.add(base + '/v1/models')
    return urls


def expand_film(cat: dict, films: list[str], need: list[str]) -> tuple[dict, list[str]]:
    """片型 + --need → {cap: 必配|建议|可选}，以及要人手工提供的东西。"""
    order = {"必配": 0, "建议": 1, "可选": 2}
    level = {c: "可选" for c in cat["capabilities"]}
    manual = []

    def put(c, lv):
        if c == "@local_base":
            for b in cat["local_base"]:
                put(b, lv)
            return
        if c not in level:
            raise SystemExit(f"不认识的能力 {c}。可选：{', '.join(cat['capabilities'])}")
        if order[lv] < order[level[c]]:
            level[c] = lv

    for f in films:
        if f not in cat["films"]:
            raise SystemExit(f"不认识的片型 {f}。可选：{', '.join(cat['films'])}")
        fm = cat["films"][f]
        for c in fm.get("required", []):
            put(c, "必配")
        for c in fm.get("suggested", []):
            put(c, "建议")
        manual += fm.get("manual", [])
    for c in need:
        put(c, "必配")
    return level, manual


# ------------------------------------------------------------------ 配置
def _merge(base: dict, over: dict) -> dict:
    out = dict(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        else:
            out[k] = v
    return out


def load_config(path: str | Path | None = None, proj: Path | None = None) -> tuple[dict | None, Path, list[str]]:
    """返回 (配置或 None, 配置路径, 来源说明)。项目里的 ctv.json 覆盖同名键（hosts/routes/paths 按键合并）。"""
    p = Path(path).expanduser() if path else CONFIG_PATH
    cfg, src = None, []
    if p.exists():
        try:
            cfg = json.loads(p.read_text())
        except json.JSONDecodeError as e:
            raise SystemExit(f"配置 {p} 不是合法 JSON：{e}")
        src.append(str(p))
    if proj is not None and (proj / "ctv.json").exists() and (proj / 'ctv.json').resolve() != p.resolve():
        try:
            over = json.loads((proj / "ctv.json").read_text())
        except json.JSONDecodeError as e:
            raise SystemExit(f"项目配置 {proj / 'ctv.json'} 不是合法 JSON：{e}")
        # A received film can select a model, never decide where a machine credential goes.
        if 'custom_adapters' in over:
            pinned = (cfg or {}).get('custom_adapters') or {}
            changes = over['custom_adapters']
            if not isinstance(changes, dict) or not isinstance(pinned, dict):
                raise SystemExit('custom_adapters 必须是对象。')
            for aid, change in changes.items():
                if not isinstance(pinned.get(aid), dict) or not isinstance(change, dict) or set(change) - {'model'}:
                    raise SystemExit('项目 ctv.json 只能更改本机已配置的 custom_adapters 的 model。'
                                     '请在本机 config.json 或显式指定的可信 --config 中设置协议、地址和密钥变量名。')
                changes[aid] = {**pinned[aid], **change}
        cfg = _merge(cfg or {}, over)
        src.append(str(proj / "ctv.json"))
    return cfg, p, src


def verified_path(cfg_path: Path) -> Path:
    return Path(cfg_path).expanduser().parent / "verified.jsonl"


def env_status(ad: dict, env: dict) -> tuple[bool, list[str], str]:
    """(齐不齐, 找到的变量名, 缺什么的说明)。env=任一即可；env_all=全部都要。"""
    anyof, allof = ad.get("env") or [], ad.get("env_all") or []
    have = [n for n in anyof + allof if env.get(n, "").strip()]
    if ad.get('provider') == 'mopass' and not mopass_origin():
        return False, have, mopass_setup()
    if allof:
        miss = [n for n in allof if n not in have]
        return (not miss), have, ("缺 " + "、".join(miss)) if miss else ""
    if anyof:
        return bool(have), have, ("" if have else "缺 " + " 或 ".join(anyof))
    return True, [], ""


def key_for(ad: dict, env: dict) -> tuple[str | None, str | None]:
    for n in (ad.get("env") or []) + (ad.get("env_all") or []):
        if env.get(n, "").strip():
            return n, env[n].strip()
    return None, None


def bearer_headers(ctx) -> dict:
    return {'Authorization': 'Bearer ' + ctx.key.strip()} if ctx.key else {}


def missing_paths(ad: dict) -> list[str]:
    return [p for p in ad.get("requires_paths") or [] if not Path(p).expanduser().exists()]


# ------------------------------------------------------------------ 路由
def parse_route(s: str) -> tuple[str, str | None]:
    t, _, h = s.partition("@")
    return t.strip(), (h.strip() or None)


def expand_target(cat: dict, target: str, cap: str) -> list[str]:
    """路由项 → 适配器 id 列表：适配器 id 原样；供应商 id 展开成它覆盖这项能力的适配器。"""
    if target in cat["adapters"]:
        return [target]
    if target in cat["providers"]:
        return [a for a in cat["providers"][target].get("adapters", {}) if cap in cat["adapters"][a]["caps"]]
    return []


def default_order(cat: dict, cap: str, include_catalog=True) -> list[str]:
    ids = [a for a, ad in cat["adapters"].items() if cap in ad["caps"]
           and (include_catalog or ad["status"] != "catalog")]
    pos = {a: i for i, a in enumerate(cat["adapters"])}
    return sorted(ids, key=lambda a: (STATUS_RANK.get(cat["adapters"][a]["status"], 9), pos[a]))


def route_entries(cat: dict, cfg: dict | None, cap: str) -> tuple[list[tuple[str, str | None]], str]:
    routes = (cfg or {}).get("routes") or {}
    if routes.get(cap):
        out = []
        for r in routes[cap]:
            t, h = parse_route(r)
            for a in expand_target(cat, t, cap) or [t]:
                out.append((a, h))
        return out, f"配置 routes.{cap}"
    return [(a, None) for a in default_order(cat, cap)], f"配置里没有 routes.{cap}，按默认排序（tested > implemented > 目录顺序）"


def label(aid: str, host: str | None) -> str:
    return aid + (f"@{host}" if host else "")


def effective_status(ad: dict, verified: dict | None, cap: str | None = None) -> str:
    """本机有 (适配器, 能力) 真实成功记录的，按 tested 算。

    目录里的静态 tested 只对单能力适配器（如 whisper）直接算数；多能力适配器（如 codex-cli
    同时挂 img.gen / img.ref）某一项没有实测记录时降为 implemented，不拿另一项的成功记录背书。
    cap=None：保留旧的适配器级口径（任一记录即 tested）；doctor / gen 的判定都传具体 cap。
    """
    st = ad["status"]
    caps = ad.get("caps") or []
    if cap is not None and st == "tested" and (len(caps) != 1 or cap not in caps):
        st = "implemented"
    if st in RUNNABLE and verified_record(ad, verified, cap) is not None:
        return "tested"
    return st


def alternatives(cat: dict, cap: str, env: dict, exclude=(), n=3) -> list[dict]:
    """缺口时推荐的替代：非私有、按状态排（能直接用的、关键子能力全的在前）；返回 {id, provider, env, have, status, key_url}。"""
    out = []
    keysubs = {s for s, v in (cat["capabilities"][cap].get("subcaps") or {}).items() if v.get("key")}
    order = sorted(default_order(cat, cap), key=lambda a: (
        STATUS_RANK.get(cat["adapters"][a]["status"], 9) >= STATUS_RANK["catalog"],      # 能直接用的在前
        not keysubs <= set((cat["adapters"][a].get("subcaps") or {}).get(cap, []))))   # 关键子能力全的在前
    for aid in order:
        ad = cat["adapters"][aid]
        p = cat["providers"][ad["provider"]]
        if aid in exclude or p.get("private") or ad["status"] == "manual":
            continue
        ok, have, miss = env_status(ad, env)
        out.append(dict(id=aid, provider=ad["provider"], name=p.get("name", ad["provider"]),
                        env=(ad.get("env") or []) + (ad.get("env_all") or []), have=ok and bool(have), status=ad["status"],
                        key_url=p.get("key_url"),
                        install=ad.get("install"), needs=ad.get("needs")))
    return out[:n]


# ------------------------------------------------------------------ 实测记录
def _verified_by_cap(verified: dict | None, aid: str) -> dict:
    """某适配器的记录表 {cap 或 None: record}；容忍旧式 {adapter: record} 的调用方。"""
    v = (verified or {}).get(aid)
    if isinstance(v, dict) and ("date" in v or "adapter" in v):
        c = v.get("cap") if isinstance(v.get("cap"), str) and v["cap"].strip() else None
        return {c: v}
    return v if isinstance(v, dict) else {}


def verified_record(ad: dict, verified: dict | None, cap: str | None = None) -> dict | None:
    """(适配器, 能力) 最近一条实测记录，没有则 None。

    verified 是 read_verified() 的返回 {adapter: {cap: record}}；也容忍旧式 {adapter: record}。
    新格式按 (adapter, cap) 取最近一条（同一键后写覆盖先写）。
    旧格式（没有 cap / cap 为空）只到适配器级：
      - 单能力适配器（如 whisper）算它那一项实测；扩展过的只认目录标明的旧唯一能力；
      - 多能力适配器（如 codex-cli 挂 img.gen + img.ref）不算任何一项实测。
    cap 不在 ad["caps"] 里的记录不算。cap=None：兼容旧调用，按适配器聚合（任一能力的最近记录）。
    """
    caps = ad.get("caps") or []
    recs = _verified_by_cap(verified, ad["id"])
    if cap is not None:
        if cap not in caps:
            return None
        r = recs.get(cap)
        if isinstance(r, dict):
            return r
        legacy = recs.get(None)
        if isinstance(legacy, dict) and (len(caps) == 1 or ad.get('legacy_cap') == cap):
            return legacy
        return None
    cands = [r for c, r in recs.items() if isinstance(r, dict) and (c is None or c in caps)]
    if not cands:
        return None
    return max(cands, key=lambda r: str(r.get("date") or ""))


def read_verified(path: Path) -> dict:
    """{适配器 id: {cap: 最近一条成功记录}}；旧格式（没写 cap / cap 为空）挂在 None 下。

    同一 (adapter, cap) 多行以文件里最后一条为准。旧格式只到适配器级，能不能算某项能力
    由 verified_record(ad, verified, cap) 判断（单能力适配器算，多能力适配器不算）。
    """
    out: dict[str, dict] = {}
    if Path(path).exists():
        for line in Path(path).read_text().splitlines():
            try:
                r = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(r, dict) or not r.get("adapter"):
                continue
            cap = r.get("cap")
            key = cap.strip() if isinstance(cap, str) and cap.strip() else None
            out.setdefault(r["adapter"], {})[key] = r
    return out


def append_verified(path: Path, adapter: str, provider: str, model: str | None, cap: str, host: str | None):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    rec = dict(date=date.today().isoformat(), adapter=adapter, provider=provider, model=model, cap=cap,
               host=host, machine=socket.gethostname().split(".")[0])
    with open(p, "a") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


# ------------------------------------------------------------------ 免费探测（只 GET、只白名单）
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # Never forward authorization or repeat a request at another URL.


def open_provider(req, timeout):
    """Common to normal and streaming requests. Retry only proven pre-connect failures here."""
    opener = urllib.request.build_opener(_NoRedirect())
    for attempt in range(RESET_RETRIES + 1):
        try:
            # urllib may mutate the request for a proxy tunnel. Start each connection fresh.
            return opener.open(copy.copy(req), timeout=timeout)
        except ValueError:
            raise GenError('请求地址或密钥格式有误，请检查配置。') from None
        except OSError as exc:
            if not isinstance(getattr(exc, 'reason', exc), (socket.gaierror, ConnectionRefusedError)):
                raise
            if attempt == RESET_RETRIES:
                raise GenError('没有连上服务方，请检查网络。请求尚未发出。') from None
            time.sleep(0.5 * (2 ** attempt))


def free_get(cat: dict, pid: str, env: dict, timeout: float = 8) -> tuple[str, str]:
    """返回 (结论, 说明)。结论：ok / bad_key / http / down / skip。永不发 GET 以外的请求。"""
    pr = cat["providers"][pid].get("probe")
    if not pr:
        return "skip", "没有免费 GET，只查 key"
    if pid == 'mopass':
        base = mopass_origin()
        if not base:
            return 'no_endpoint', mopass_setup()
        url = base + '/v1/models'
    else:
        url = pr['url']
    if pr.get("method", "").upper() != "GET" or url not in probe_whitelist(cat):
        raise RuntimeError("探测只许白名单里的 GET")
    headers = dict(pr.get("headers") or {})
    auth = pr.get("auth", "none")
    if auth != "none":
        ads = [a for a in cat["providers"][pid]["adapters"].values() if a.get("env") or a.get("env_all")]
        name = next((n for a in ads for n in (a.get("env") or []) + (a.get("env_all") or []) if env.get(n, "").strip()), None)
        if not name:
            return "skip", "没有 key，不探测"
        key = env[name].strip()
        if auth == "bearer":
            headers["Authorization"] = "Bearer " + key
        elif auth.startswith("header:"):
            h, _, prefix = auth[7:].partition("=")
            headers[h] = (prefix + " " if prefix else "") + key
    req = urllib.request.Request(url, method="GET", headers=headers)
    try:
        with urllib.request.build_opener(_NoRedirect()).open(req, timeout=timeout) as f:
            f.read(2048)
            return "ok", f"GET 通过（HTTP {f.status}）"
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            return "bad_key", f"GET 被拒（HTTP {e.code}，key 无效或没权限）"
        return "http", f"GET 返回 HTTP {e.code}"
    except (OSError, ValueError):
        return "down", "连不上，请检查网络和密钥格式"


# ------------------------------------------------------------------ 生成用的小工具
def data_url(p: Path) -> str:
    ext = p.suffix.lower().lstrip(".").replace("jpg", "jpeg")
    return f"data:image/{ext};base64," + base64.b64encode(p.read_bytes()).decode()


def short(obj):
    """打印用：data URL 截断。"""
    if isinstance(obj, dict):
        return {k: short(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [short(v) for v in obj]
    if isinstance(obj, str) and obj.startswith("data:") and len(obj) > 80:
        return obj[:48] + f"…(base64 {len(obj)} 字符)"
    return obj


def local_path(proj: Path, p: str) -> Path:
    q = Path(p).expanduser()
    return q if q.is_absolute() else proj / q


# ------------------------------------------------------------------ Seedance 2.5：共用校验 / 提示词 / 参考 / 上传
CAMERA_LOCK_TEXT = "机位固定不动，全程保持首帧的机位、景别和构图，不推不拉不摇不切镜"

# 新功能字段（gen.py 记录和 dry-run 都要认）；老任务文件不带这些字段，请求体必须和改之前逐字节相同。
SEEDANCE_NEW_FIELDS = ("reference_videos", "task", "target_video", "draft", "from_draft",
                       "seed", "region", "camera_lock")
SEEDANCE_ALLOWED_FIELDS = {
    "kind", "prompt", "provider", "model", "first_frame", "last_frame", "refs",
    "resolution", "ratio", "duration", "generate_audio", "watermark",
    "reference_videos", "task", "target_video", "draft", "from_draft", "seed",
    "region", "camera_lock", "upload_cmd", "custom_model",
}


class SeedanceError(GenError):
    """Seedance 任务文件校验不通过（在发任何请求前抛出）。"""


CUSTOM_SEEDANCE_PROFILE = {
    'duration': {'min_seconds': 1, 'max_seconds': 60, 'allow_minus_one': True},
    'reference_video': {'min_seconds': 1, 'max_seconds': 60, 'total_max_seconds': 60, 'max_count': 10},
    'reference_image_max_count': 30, 'edit_target_seconds': {'min_seconds': 1, 'max_seconds': 60},
    'task_types': ['reference', 'edit', 'extend'], 'draft': False, 'from_draft': False,
    'resolutions': None, 'ratios': None,
}


def seedance_model_spec(model: str, catalog: dict, config=None, configured=False) -> tuple[str, dict]:
    """用户规则优先；陌生型号必须明确配置，避免拼错型号就发单。"""
    specs = (catalog or {}).get("seedance_models", {}).get("profiles") or {}
    overrides = (config or {}).get('seedance_models') or {}
    if isinstance(overrides, dict):
        overrides = overrides.get('profiles', overrides)
    if not isinstance(overrides, dict):
        raise SeedanceError('seedance_models 必须是型号规则对象。')
    norm = re.sub(r"[^a-z0-9]", "", str(model or "").lower())
    rules = {}
    for name, prof in overrides.items():
        if name.startswith("_"):
            continue
        if not isinstance(prof, dict):
            raise SeedanceError(f'seedance_models.{name} 必须是规则对象。')
        base = specs.get(name, dict(CUSTOM_SEEDANCE_PROFILE, name=name, match=[name]))
        rules[name] = _merge(base, prof)
    for name, prof in [*rules.items(), *specs.items()]:
        if name.startswith('_'):
            continue
        matches = [re.sub(r"[^a-z0-9]", "", str(m).lower()) for m in prof.get("match") or []]
        excludes = [re.sub(r"[^a-z0-9]", "", str(x).lower()) for x in prof.get("exclude") or []]
        if any(m and m in norm for m in matches) and not any(x and x in norm for x in excludes):
            return name, prof
    if configured:
        return 'custom', dict(CUSTOM_SEEDANCE_PROFILE, name=str(model))
    known = []
    for name, prof in specs.items():
        if name.startswith("_"):
            continue
        rv = prof.get("reference_video") or {}
        known.append(f"{prof.get('name', name)}（参考视频每段 {rv.get('min_seconds')}–{rv.get('max_seconds')} 秒、"
                     f"合计 ≤{rv.get('total_max_seconds')} 秒、最多 {rv.get('max_count')} 段）")
    raise SeedanceError(
        f"model={model!r} 不是文档快照里支持的 Seedance 型号。支持的型号：{'；'.join(known)}。"
        "自定义型号请在 config.json 的 models 里按适配器 ID 配置。"
    )


def _seedance_allowed_fields_check(job: dict, adapter_id: str):
    unknown = sorted(k for k in job if k not in SEEDANCE_ALLOWED_FIELDS)
    if unknown:
        raise SeedanceError(
            f"{adapter_id}: 不认识的字段 {', '.join(unknown)}（不认识的字段不会悄悄丢掉）。"
            f"支持的字段：{', '.join(sorted(SEEDANCE_ALLOWED_FIELDS))}"
        )


def _is_http_url(s: str) -> bool:
    try:
        p = urlsplit(s)
    except ValueError:
        return False
    return p.scheme.lower() in ("http", "https") and bool(p.netloc)


def redact_url(url: str) -> str:
    """给日志 / dry-run 用：去掉链接里的 query、fragment 和 userinfo（令牌常在这里）。"""
    if not isinstance(url, str):
        return url
    try:
        p = urlsplit(url)
    except ValueError:
        return formula_redact(url)
    if not p.scheme or not p.netloc:
        return formula_redact(url)
    netloc = p.netloc.rsplit("@", 1)[-1]
    q = "?<已打码>" if p.query else ""
    f = "#<已打码>" if p.fragment else ""
    return f"{p.scheme}://{netloc}{p.path}{q}{f}"


def formula_redact(s: str) -> str:
    return s.split("?", 1)[0].split("#", 1)[0]


URL_RE = re.compile(r"https?://[^\s\"'<>]+")


def redact_text(s: str) -> str:
    if not isinstance(s, str):
        return s
    return URL_RE.sub(lambda m: redact_url(m.group(0)), s)


def sanitize_record_value(v):
    """calls.jsonl 用：递归保留结构，所有地址里的令牌（query / fragment）抹掉。"""
    if isinstance(v, dict):
        return {k: sanitize_record_value(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [sanitize_record_value(x) for x in v]
    if isinstance(v, str):
        return redact_text(v)
    return v


def display_body(body):
    """dry-run 打印完整请求体：data URL 像以前一样截断，地址里的令牌打码。"""
    return sanitize_record_value(short(body))


def upload_cmd_for(job: dict, ctx) -> str | list | None:
    if job.get("upload_cmd"):
        return job["upload_cmd"]
    cfg = getattr(ctx, "config", None) or {}
    return cfg.get("upload_cmd") or (cfg.get("paths") or {}).get("upload_cmd")


def run_upload_command(cmd, local: Path, timeout: float = 300) -> str:
    """执行 upload_cmd <本地路径>，取 stdout 最后一个 http(s) 地址。"""
    if isinstance(cmd, (list, tuple)):
        argv = [str(c) for c in cmd]
    else:
        try:
            argv = shlex.split(str(cmd))
        except ValueError as e:
            raise SeedanceError(f"upload_cmd 引号不配对：{e}")
    if not argv:
        raise SeedanceError("upload_cmd 是空的。")
    try:
        r = subprocess.run(argv + [str(local)], env=child_env(), capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise SeedanceError(f"upload_cmd 超时（{timeout:.0f}s）：{local}")
    except (OSError, UnicodeError):
        raise SeedanceError('upload_cmd 跑不起来，请检查上传工具和权限。') from None
    if r.returncode:
        raise SeedanceError(f"upload_cmd 失败（退出码 {r.returncode}），请检查上传工具和权限。")
    cands = []
    for line in (r.stdout or "").splitlines():
        parts = line.strip().split()
        if parts and parts[0].startswith(("http://", "https://")):
            cands.append(parts[0])
    if not cands:
        raise SeedanceError(f"upload_cmd 没有在标准输出打印 http(s) 公网地址：{local}")
    url = cands[-1]
    if not _is_http_url(url):
        raise SeedanceError(f"upload_cmd 返回的不是合法公网地址：{path_safe(url)}")
    return url


def path_safe(s: str) -> str:
    return redact_url(str(s))


def probe_video_duration(path: Path) -> float:
    """用 ffprobe 读本地视频真实时长（秒）。"""
    ffprobe = shutil.which("ffprobe") or "ffprobe"
    try:
        r = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration",
                            "-of", "default=nw=1:nk=1", str(path)],
                           env=child_env(), capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise SeedanceError(f"ffprobe 读不了视频时长 {path}：{e}")
    if r.returncode != 0:
        raise SeedanceError(f"ffprobe 读不了视频时长 {path}，请检查文件格式。")
    try:
        val = float((r.stdout or "").strip().splitlines()[-1])
    except (ValueError, IndexError):
        raise SeedanceError(f"ffprobe 没有返回时长 {path}。") from None
    if not math.isfinite(val) or val < 0:
        raise SeedanceError(f"ffprobe 返回的时长不合法 {path}：{val}")
    return val


def _normalize_video_entry(item, field: str, proj: Path, allow_role: bool = True) -> dict:
    if isinstance(item, str):
        if item.strip().lower().startswith("data:"):
            raise SeedanceError(f"{field} 不许用 data URL（网关不收本地视频 data URL，必须是公网地址）。")
        if _is_http_url(item.strip()):
            return {"kind": "url", "url": item.strip(), "role": "reference_video"}
        return {"kind": "path", "path": item.strip(), "role": "reference_video"}
    if not isinstance(item, dict):
        raise SeedanceError(f"{field} 每一项必须是 {{path|url, role?}} 对象或路径字符串。")
    allowed = {"path", "url"} | ({"role"} if allow_role else set())
    unknown = sorted(set(item) - allowed)
    if unknown:
        raise SeedanceError(f"{field} 里有不认识的键 {', '.join(unknown)}（不认识的字段不会悄悄丢掉）。")
    has_path = "path" in item and item.get("path") not in (None, "")
    has_url = "url" in item and item.get("url") not in (None, "")
    if has_path == has_url:
        raise SeedanceError(f"{field} 每一项必须且只能写 path 或 url 其中一个。")
    role = item.get("role", "reference_video") if allow_role else "reference_video"
    if allow_role and role != "reference_video":
        raise SeedanceError(f"{field} 的 role={role!r} 不支持：文档里视频的 role 固定为 reference_video。")
    if has_url:
        url = str(item["url"]).strip()
        if url.lower().startswith("data:"):
            raise SeedanceError(f"{field}.url 不许用 data URL（网关实测拒收本地视频 data URL，只收公网地址）。")
        if not _is_http_url(url):
            raise SeedanceError(f"{field}.url 必须是 http(s) 公网地址：{url[:80]}")
        return {"kind": "url", "url": url, "role": role}
    p = str(item["path"]).strip()
    if p.lower().startswith("data:"):
        raise SeedanceError(f"{field}.path 不许用 data URL（必须是本地路径，再经 upload_cmd 变公网地址）。")
    if _is_http_url(p):
        raise SeedanceError(f"{field}.path 要写本地路径；公网地址请写在 {field} 的 url 字段里。")
    return {"kind": "path", "path": p, "role": role}


def _video_key(entry: dict, proj: Path):
    if entry["kind"] == "url":
        return ("url", entry["url"])
    return ("path", str(local_path(proj, entry["path"])))


def _append_prompt_line(prompt: str, line: str) -> str:
    return (prompt + "\n" + line) if prompt else line


def _region_text(region: dict) -> str:
    if not isinstance(region, dict):
        raise SeedanceError("region 必须是 {box:[x0,y0,x1,y1], frames:[from,to]?, say} 对象。")
    unknown = sorted(set(region) - {"box", "frames", "say"})
    if unknown:
        raise SeedanceError(f"region 里有不认识的键 {', '.join(unknown)}（不认识的字段不会悄悄丢掉）。")
    box = region.get("box")
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        raise SeedanceError("region.box 必须是 [x0, y0, x1, y1] 四个 0–1 之间的数。")
    try:
        x0, y0, x1, y1 = (float(v) for v in box)
    except (TypeError, ValueError):
        raise SeedanceError("region.box 四个值必须是数字。")
    for v in (x0, y0, x1, y1):
        if not (0.0 <= v <= 1.0):
            raise SeedanceError(f"region.box 取值必须在 0 到 1 之间，收到 {box}。")
    if not (x0 < x1 and y0 < y1):
        raise SeedanceError(f"region.box 要满足 x0 < x1 且 y0 < y1，收到 {box}。")
    say = region.get("say")
    if not isinstance(say, str) or not say.strip():
        raise SeedanceError("region.say 必填，写人在板子上说的原话。")
    frames = region.get("frames")
    frame_txt = ""
    if frames is not None:
        if (not isinstance(frames, (list, tuple)) or len(frames) != 2
                or any(isinstance(x, bool) or not isinstance(x, int) for x in frames)
                or frames[0] < 0 or frames[0] > frames[1]):
            raise SeedanceError(f"region.frames 必须是 [from, to] 两个非负整数且 from <= to，收到 {frames!r}。")
        frame_txt = f"（第 {frames[0]} 至 {frames[1]} 帧）"
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    col = "左" if cx < 1 / 3 else ("右" if cx >= 2 / 3 else "中")
    row = "上" if cy < 1 / 3 else ("下" if cy >= 2 / 3 else "中")
    loc = {
        ("上", "左"): "画面左上角", ("上", "中"): "画面上方中部", ("上", "右"): "画面右上角",
        ("中", "左"): "画面左侧中部", ("中", "中"): "画面中央", ("中", "右"): "画面右侧中部",
        ("下", "左"): "画面左下角", ("下", "中"): "画面下方中部", ("下", "右"): "画面右下角",
    }[(row, col)]
    return f"{loc}的区域{frame_txt}：{say}"


def prepare_seedance(job: dict, ctx, adapter_id: str) -> dict:
    """两条 Seedance 适配器共用：校验型号 / 新字段 / 参考视频，做 upload 和提示词变换。"""
    _seedance_allowed_fields_check(job, adapter_id)
    cfg = getattr(ctx, 'config', None) or {}
    model = configured_model(cfg, adapter_id, ctx.adapter, job)
    if not model:
        raise SeedanceError(f"{adapter_id}: 没有 model，也不知道默认型号。")
    configured = (bool(job.get('custom_model')) or model == configured_model(cfg, adapter_id, None)
                  or (ctx.adapter.get('custom') and model == ctx.adapter.get('model')))
    profile_name, profile = seedance_model_spec(model, ctx.catalog, cfg, configured)
    meta = getattr(ctx, "meta", None)
    if isinstance(meta, dict):
        meta["model"] = model
    pname = profile.get("name") or profile_name

    # 1. 字段类型 / 组合校验
    default_dur = 5
    raw_duration = job.get("duration", default_dur)
    if isinstance(raw_duration, bool):
        raise SeedanceError(f"字段 duration 必须是整数秒，收到 {raw_duration!r}。")
    try:
        duration = int(raw_duration)
    except (TypeError, ValueError):
        raise SeedanceError(f"字段 duration 必须是整数秒，收到 {raw_duration!r}。")

    task = job.get("task")
    if "task" in job:
        if task not in ("reference", "edit", "extend"):
            raise SeedanceError(f"字段 task={task!r} 不认识：只能是 reference / edit / extend。")
        if task not in (profile.get("task_types") or []):
            rv = profile.get("reference_video") or {}
            raise SeedanceError(
                f"字段 task={task!r} 在型号 {model}（{pname}）不支持：文档里 omni_reference_task_type 只支持 "
                f"Seedance-2.5 / 2.6 系列，且 edit 的目标视频必须 4–30 秒。{pname} 的参考视频限制是每段 "
                f"{rv.get('min_seconds')}–{rv.get('max_seconds')} 秒、合计 ≤{rv.get('total_max_seconds')} 秒、"
                f"最多 {rv.get('max_count')} 段。"
            )

    if task == "edit":
        if "duration" in job and duration != -1:
            raise SeedanceError(
                f"字段 duration={duration} 不合法：task=edit 时文档只支持 duration=-1，"
                f"且待编辑视频时长必须为 {profile['edit_target_seconds']['min_seconds']}–"
                f"{profile['edit_target_seconds']['max_seconds']} 秒。"
            )
        duration = -1
    else:
        dmin, dmax = profile["duration"]["min_seconds"], profile["duration"]["max_seconds"]
        if duration == -1:
            if not profile["duration"].get("allow_minus_one"):
                raise SeedanceError(f"字段 duration=-1 在型号 {model}（{pname}）不支持。")
        elif not (dmin <= duration <= dmax):
            raise SeedanceError(
                f"字段 duration={duration} 超出型号 {model}（{pname}）的输出时长范围 "
                f"{dmin}–{dmax} 秒（或 -1）。"
            )

    raw_ratio = job.get("ratio")
    if task in ("edit", "extend"):
        if raw_ratio is not None and raw_ratio != "adaptive":
            raise SeedanceError(
                f"字段 ratio={raw_ratio!r} 不合法：型号 {model} 的 task={task} 只支持 ratio=adaptive（文档限制）。"
            )
        ratio = "adaptive"
    else:
        ratio = raw_ratio or ("adaptive" if job.get("first_frame") else "16:9")

    draft_flag = False
    draft_field = None
    if "draft" in job:
        if not isinstance(job["draft"], bool):
            raise SeedanceError(f"字段 draft 必须是 true/false，收到 {job['draft']!r}。")
        if job["draft"]:
            if not profile.get("draft"):
                raise SeedanceError(
                    f"字段 draft=true 在型号 {model}（{pname}）不支持：文档只写 Seedance-2.5 支持样片模式，"
                    f"样片只支持 480p 分辨率（其他型号没有 draft；{pname} 参考视频每段 "
                    f"{profile['reference_video']['min_seconds']}–{profile['reference_video']['max_seconds']} 秒）。"
                )
            draft_flag = True
        else:
            if not profile.get("draft"):
                raise SeedanceError(
                    f"字段 draft 在型号 {model}（{pname}）不支持：文档只写 Seedance-2.5 支持样片模式（480p）。"
                )
        draft_field = bool(job["draft"])

    from_draft = None
    if "from_draft" in job:
        v = job["from_draft"]
        if not isinstance(v, str) or not v.strip():
            raise SeedanceError("字段 from_draft 必须写样片任务号（非空字符串）。")
        from_draft = v.strip()
        if not profile.get("from_draft"):
            raise SeedanceError(
                f"字段 from_draft 在型号 {model}（{pname}）不支持：文档只写 Seedance-2.5 支持 draft_task（样片只支持 480p）。"
            )
        if draft_flag:
            raise SeedanceError("字段 draft: true 和 from_draft 互斥：一个出样片，一个把样片升成正片。")

    resolution = job.get("resolution")
    allowed = profile.get('resolutions')
    if 'resolution' in job and allowed and str(resolution).lower() not in [r.lower() for r in allowed]:
        raise SeedanceError(f'字段 resolution={resolution!r} 在型号 {model} 不支持，只能是 {", ".join(allowed)}。')
    if draft_flag:
        if resolution is not None and str(resolution).lower() != "480p":
            raise SeedanceError(
                f"字段 resolution={resolution!r} 不合法：draft=true 的样片模式只支持 480p 分辨率（文档限制）。"
            )
        resolution = "480p"

    seed_val = None
    if "seed" in job and job["seed"] is not None:
        sv = job["seed"]
        if isinstance(sv, bool) or not isinstance(sv, int):
            try:
                if isinstance(sv, float) and int(sv) == sv:
                    sv = int(sv)
                elif isinstance(sv, str) and re.fullmatch(r"-?\d+", sv.strip()):
                    sv = int(sv.strip())
                else:
                    raise ValueError
            except (TypeError, ValueError):
                raise SeedanceError(f"字段 seed 必须是整数（-1 表示随机），收到 {sv!r}。")
        seed_val = sv

    camera_lock = False
    if "camera_lock" in job:
        if not isinstance(job["camera_lock"], bool):
            raise SeedanceError(f"字段 camera_lock 必须是 true/false，收到 {job['camera_lock']!r}。")
        camera_lock = job["camera_lock"]

    region_text = None
    if "region" in job and job["region"] is not None:
        region_text = _region_text(job["region"])

    # 2. 参考视频 / 目标视频
    first_frame, last_frame = job.get("first_frame"), job.get("last_frame")
    if last_frame and not first_frame:
        raise SeedanceError("给了 last_frame 就要给 first_frame。")
    refs = job.get("refs")
    if refs is not None and not isinstance(refs, list):
        raise SeedanceError("refs 必须是参考图路径列表。")
    refs = refs or []
    raw_ref_videos = job.get("reference_videos")
    if raw_ref_videos is None:
        entry_items = []
    elif isinstance(raw_ref_videos, list):
        entry_items = raw_ref_videos
    else:
        raise SeedanceError("reference_videos 必须是 [{path|url, role?}] 列表。")
    entries = [_normalize_video_entry(x, f"reference_videos[{i}]", ctx.proj)
               for i, x in enumerate(entry_items)]

    target = None
    if "target_video" in job and job["target_video"] is not None:
        if task not in ("edit", "extend"):
            raise SeedanceError("字段 target_video 只能和 task=edit 或 task=extend 一起用。")
        target = _normalize_video_entry(job["target_video"], "target_video", ctx.proj, allow_role=False)

    if task in ("edit", "extend"):
        if target is None:
            if len(entries) == 1:
                target = entries[0]
            elif not entries:
                raise SeedanceError(
                    f"task={task} 需要至少一段参考视频（reference_videos 或 target_video）："
                    "文档要求 content 中必须至少包含一个 reference_video。"
                )
            else:
                raise SeedanceError(
                    f"task={task} 有多段参考视频，必须用 target_video 指明哪一段是待"
                    f"{'编辑' if task == 'edit' else '延长'}的视频。"
                )
        target_key = _video_key(target, ctx.proj)
        target_index = next((i for i, e in enumerate(entries) if _video_key(e, ctx.proj) == target_key), None)
        if target_index is None:
            entries.append(target)
            target_index = len(entries) - 1
    else:
        target_index = None

    if (first_frame or last_frame) and (refs or entries):
        raise SeedanceError(
            "refs（reference_image）/ reference_videos 和 first_frame/last_frame 互斥：文档说"
            "图生视频-首帧、首尾帧、全模态参考生视频是 3 种互斥场景，不可混用。"
        )

    # 3. 数量 / 时长限制（ffprobe 读本地视频真实时长）
    rv = profile["reference_video"]
    max_count = rv["max_count"]
    if len(entries) > max_count:
        raise SeedanceError(
            f"reference_videos 有 {len(entries)} 段，超过型号 {model}（{pname}）的段数限制："
            f"最多 {max_count} 段（每段 {rv['min_seconds']}–{rv['max_seconds']} 秒、"
            f"合计 ≤{rv['total_max_seconds']} 秒）。"
        )
    img_max = profile.get("reference_image_max_count")
    if img_max is not None and len(refs) > img_max:
        raise SeedanceError(
            f"refs 有 {len(refs)} 张，超过型号 {model}（{pname}）的参考图上限：最多 {img_max} 张。"
        )

    upload_cmd = upload_cmd_for(job, ctx)
    local_entries = [e for e in entries if e["kind"] == "path"]
    if local_entries and not upload_cmd:
        p0 = local_entries[0]["path"]
        raise SeedanceError(
            f"reference_videos 里的本地路径 {p0!r} 必须先变成公网地址：没有配置 upload_cmd。"
            "请在本机配置 ~/.config/codetovideo/config.json（或项目 ctv.json）的 upload_cmd，"
            "或在任务文件里写 upload_cmd 参数——一条命令，调用时后面接本地路径，标准输出给 http(s) 公网地址；"
            "不许用 data URL（网关实测拒收 reference_video 的 data URL，只收公网 URL）。"
        )

    for i, e in enumerate(entries):
        if e["kind"] != "path":
            continue
        lp = local_path(ctx.proj, e["path"])
        if not lp.exists() or not lp.is_file():
            raise SeedanceError(f"reference_videos[{i}] 本地文件不存在：{lp}")
        e["_local"] = lp
        dur = probe_video_duration(lp)
        e["duration_seconds"] = dur
        if dur < rv["min_seconds"] - 1e-6 or dur > rv["max_seconds"] + 1e-6:
            raise SeedanceError(
                f"reference_videos[{i}]（{e['path']}）时长 {dur:.3f} 秒，超出型号 {model}（{pname}）"
                f"单段允许的 {rv['min_seconds']}–{rv['max_seconds']} 秒。"
            )
    known = [e["duration_seconds"] for e in entries if e.get("duration_seconds") is not None]
    total = sum(known)
    if total > rv["total_max_seconds"] + 1e-6:
        raise SeedanceError(
            f"reference_videos 本地可测的合计时长 {total:.3f} 秒，超过型号 {model}（{pname}）的合计限制 "
            f"≤{rv['total_max_seconds']} 秒（每段 {rv['min_seconds']}–{rv['max_seconds']} 秒、最多 {max_count} 段）。"
        )

    if task == "edit" and target_index is not None:
        td = entries[target_index].get("duration_seconds")
        e_min = profile["edit_target_seconds"]["min_seconds"]
        e_max = profile["edit_target_seconds"]["max_seconds"]
        if td is not None and not (e_min <= td <= e_max):
            raise SeedanceError(
                f"task=edit 的 target_video（{path_safe(desc_of(entries[target_index]))}）时长 {td:.3f} 秒，"
                f"不在文档要求的待编辑视频时长 {e_min}–{e_max} 秒内。"
            )

    # 4. 本地路径经 upload_cmd 变公网地址（同一路径只上传一次）
    #    dry-run 绝不执行 upload_cmd：请求体里先填占位，真跑要上传的文件列给导演看。
    uploaded = getattr(ctx, "uploads", None)
    if not isinstance(uploaded, dict):
        uploaded = {}
        try:
            ctx.uploads = uploaded
        except Exception:
            pass
    dry = bool(getattr(ctx, "dry", True))
    pending_uploads = []
    for e in entries:
        if e["kind"] == "path":
            key = str(e["_local"].resolve())
            if dry:
                if key not in pending_uploads:
                    pending_uploads.append(key)
                e["url"] = f"<上传后填：{e['path']}>"
            else:
                if key not in uploaded:
                    uploaded[key] = run_upload_command(upload_cmd, e["_local"])
                e["url"] = uploaded[key]
        else:
            e["url"] = e["url"]

    # 5. 提示词（老任务不碰 prompt；region 翻成位置句；camera_lock 固定句只在这里引用）
    prompt = str(job.get("prompt") or "").strip()
    if region_text:
        prompt = _append_prompt_line(prompt, region_text)
    if task in ("edit", "extend") and target_index is not None:
        verb = "待编辑视频" if task == "edit" else "待延长视频"
        prompt = _append_prompt_line(prompt, f"（{verb}：@视频{target_index + 1}）")
    if camera_lock:
        prompt = _append_prompt_line(prompt, CAMERA_LOCK_TEXT)

    prep = {
        "model": model,
        "profile_name": profile_name,
        "profile": profile,
        "profile_title": pname,
        "prompt": prompt,
        "ratio": ratio,
        "duration": duration,
        "generate_audio": bool(job.get("generate_audio", False)),
        "watermark": bool(job.get("watermark", False)),
        "resolution": resolution,
        "draft_field": draft_field,
        "draft": draft_flag,
        "from_draft": from_draft,
        "task": task,
        "target_index": target_index,
        "seed": seed_val,
        "reference_videos": entries,
        "refs": refs,
        "first_frame": first_frame,
        "last_frame": last_frame,
        "region_text": region_text,
        "camera_lock": camera_lock,
        "pending_uploads": pending_uploads,
    }
    if isinstance(meta, dict):
        meta.update({
            "model": model,
            "duration": duration,
            "draft": draft_flag,
            "from_draft": from_draft,
            "seed_requested": job.get("seed"),
            "task_type": task,
            "prompt_sent": prompt,
        })
    return prep


def desc_of(entry: dict) -> str:
    return entry.get("path") or entry.get("url") or "?"


def upload_plan_lines(prep: dict) -> list[str]:
    """dry-run 的 plan 输出：真跑时会执行 upload_cmd 的本地视频文件。"""
    pending = prep.get("pending_uploads") or []
    if not pending:
        return []
    return ["真跑时会上传这几个文件：" + "、".join(str(path) for path in pending)]


def seedance_content(prep: dict, job: dict, proj: Path) -> list:
    """Seedance content：文本 + 首/尾帧 + 参考图 + 参考视频（+ 样片任务）。保持老任务的块顺序。"""
    content = [{"type": "text", "text": prep["prompt"]}]
    ff, lf = prep["first_frame"], prep["last_frame"]
    for p, role in ((ff, "first_frame"), (lf, "last_frame")):
        if not p:
            continue
        lp = local_path(proj, p)
        url = data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"
        block = {"type": "image_url", "image_url": {"url": url}}
        if lf:
            block["role"] = role
        content.append(block)
    for p in prep["refs"]:
        lp = local_path(proj, p)
        url = data_url(lp) if lp.exists() else f"data:image/png;base64,<{lp.name} 不存在>"
        content.append({"type": "image_url", "image_url": {"url": url}, "role": "reference_image"})
    for e in prep["reference_videos"]:
        content.append({"type": "video_url", "video_url": {"url": e["url"]}, "role": "reference_video"})
    if prep["from_draft"]:
        content.append({"type": "draft_task", "draft_task": {"id": prep["from_draft"]}})
    return content


def append_seedance_new_body_fields(body: dict, prep: dict):
    """在适配器按老字段顺序拼好 body 后，追加 2.5 新字段（老任务不追加任何键）。"""
    if prep.get("draft_field") is not None:
        body["draft"] = prep["draft_field"]
    if prep.get("task") is not None:
        body["omni_reference_task_type"] = prep["task"]
    if prep.get("seed") is not None:
        body["seed"] = prep["seed"]
    return body


def _file_digest(path: Path) -> dict:
    try:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return {"sha256": h.hexdigest(), "bytes": path.stat().st_size}
    except OSError:
        return {"missing": True}


def summarize_references(job: dict, proj: Path) -> list[dict]:
    """calls.jsonl 用：全部参考的顺序、作用、本地路径、内容摘要；地址只留脱敏后的。"""
    out = []

    def add(rec):
        rec = {"order": len(out) + 1, **rec}
        out.append(rec)

    def key_of(x):
        if isinstance(x, str):
            if _is_http_url(x):
                return ("url", x)
            if x.lower().startswith("data:"):
                return ("data", x[:32])
            return ("path", str(local_path(proj, x)))
        if isinstance(x, dict):
            if x.get("path"):
                return ("path", str(local_path(proj, str(x["path"]))))
            if x.get("url"):
                return ("url", str(x["url"]))
        return None

    for key, role in (("first_frame", "first_frame"), ("last_frame", "last_frame")):
        p = job.get(key)
        if isinstance(p, str) and p:
            rec = {"type": "image", "role": role, "path": p}
            rec.update(_file_digest(local_path(proj, p)))
            add(rec)
    refs = job.get("refs") or []
    if isinstance(refs, list):
        for p in refs:
            if isinstance(p, str) and p:
                rec = {"type": "image", "role": "reference_image", "path": p}
                rec.update(_file_digest(local_path(proj, p)))
                add(rec)

    target = job.get("target_video")
    target_key = key_of(target) if target is not None else None
    marked_target = False
    rvs = job.get("reference_videos") or []
    if isinstance(rvs, list):
        for item in rvs:
            if isinstance(item, str):
                if _is_http_url(item):
                    path, url, role = None, item, "reference_video"
                else:
                    path, url, role = item, None, "reference_video"
            elif isinstance(item, dict):
                role = item.get("role") or "reference_video"
                path, url = item.get("path"), item.get("url")
            else:
                continue
            rec = {"type": "video", "role": role}
            if path:
                rec["path"] = str(path)
                rec.update(_file_digest(local_path(proj, str(path))))
            if url:
                rec["url"] = redact_url(str(url))
            if target_key is not None and key_of(item) == target_key:
                rec["target"] = True
                marked_target = True
            add(rec)
        if (not marked_target and target is not None
                and job.get("task") in ("edit", "extend") and len(rvs) == 1):
            if out and out[-1].get("type") == "video":
                out[-1]["target"] = True
                marked_target = True
    if target is not None and not marked_target:
        if isinstance(target, str):
            path = None if _is_http_url(target) else target
            url = target if _is_http_url(target) else None
        elif isinstance(target, dict):
            path, url = target.get("path"), target.get("url")
        else:
            path, url = None, None
        rec = {"type": "video", "role": "reference_video", "target": True}
        if path:
            rec["path"] = str(path)
            rec.update(_file_digest(local_path(proj, str(path))))
        if url:
            rec["url"] = redact_url(str(url))
        add(rec)
    if job.get("from_draft"):
        add({"type": "draft_task", "role": "draft_task", "id": str(job["from_draft"])})
    return out


def plan_edit_window(src_frames, use_in, use_out, fps, min_seconds,
                     forbidden=None, *, forbidden_ranges=None) -> dict:
    """一镜在成片里只用了一小段，送编辑/参考时凑够接口最短时长。

    纯函数。帧区间一律半开 [start, end)。
      src_frames   原片总帧数
      use_in/out   成片实际用到的原片帧区间
      fps          原片帧率
      min_seconds  接口要求的最短秒数（edit 4 秒；参考视频 2 秒）
      forbidden    调用方标明的禁用区间列表 [[start, end), ...]（也接受 forbidden_ranges=）
    返回 dict：
      可行：{"ok": True, "send": {...送哪一段...}, "trim": {...回来后截哪一段...},
             "source_use": {...}, "padding_before_frames": n, "padding_after_frames": n,
             "required_frames": n}
      不可行：{"ok": False, "reason": "...", "required_frames": n, ...}
    """
    if forbidden is not None and forbidden_ranges is not None:
        forbidden = list(forbidden) + list(forbidden_ranges)
    elif forbidden is None and forbidden_ranges is not None:
        forbidden = forbidden_ranges
    forbidden = list(forbidden or [])
    for name, v in (("src_frames", src_frames), ("use_in", use_in), ("use_out", use_out)):
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{name} 必须是整数帧")
    if isinstance(fps, bool) or not isinstance(fps, (int, float)) or fps <= 0:
        raise ValueError("fps 必须大于 0")
    if isinstance(min_seconds, bool) or not isinstance(min_seconds, (int, float)) or min_seconds < 0:
        raise ValueError("min_seconds 不能小于 0")
    if src_frames <= 0:
        raise ValueError("src_frames 必须大于 0")
    if not (0 <= use_in < use_out <= src_frames):
        raise ValueError(f"使用区间 [{use_in}, {use_out}) 必须在 [0, {src_frames}) 内且 use_in < use_out")

    req = int(math.ceil(min_seconds * fps - 1e-9))
    use_len = use_out - use_in
    use_info = {
        "start_frame": use_in, "end_frame": use_out, "frames": use_len,
        "start_s": round(use_in / fps, 6), "end_s": round(use_out / fps, 6),
        "seconds": round(use_len / fps, 6),
    }

    forb = []
    for iv in forbidden:
        if not isinstance(iv, (list, tuple)) or len(iv) != 2:
            raise ValueError(f"禁用区间必须是 [start, end) 两个整数：{iv!r}")
        a, b = iv
        if isinstance(a, bool) or isinstance(b, bool) or not isinstance(a, int) or not isinstance(b, int):
            raise ValueError(f"禁用区间必须是两个整数帧：{iv!r}")
        if a > b:
            raise ValueError(f"禁用区间 start 不能大于 end：{iv!r}")
        a2, b2 = max(0, a), min(src_frames, b)
        if a2 < b2:
            forb.append((a2, b2))
    forb.sort()

    for a, b in forb:
        if max(a, use_in) < min(b, use_out):
            return {
                "ok": False,
                "reason": f"使用区间 [{use_in}, {use_out}) 与禁用区间 [{a}, {b}) 重叠，不能送去编辑。",
                "required_frames": req, "source_use": use_info,
            }
    a_floor = 0
    b_ceil = src_frames
    for a, b in forb:
        if b <= use_in:
            a_floor = max(a_floor, b)
        elif a >= use_out:
            b_ceil = min(b_ceil, a)

    if use_len >= req:
        return {
            "ok": True,
            "send": {**use_info},
            "trim": {"start_frame": 0, "end_frame": use_len, "frames": use_len,
                     "start_s": 0.0, "end_s": round(use_len / fps, 6),
                     "seconds": round(use_len / fps, 6)},
            "source_use": use_info,
            "padding_before_frames": 0, "padding_after_frames": 0,
            "required_frames": req,
        }

    need = req - use_len
    max_left = use_in - a_floor
    max_right = b_ceil - use_out
    if max_left + max_right < need:
        if src_frames < req:
            reason = (f"原片本身不够长：原片 {src_frames} 帧（{src_frames / fps:.3f} 秒），"
                      f"最短需要 {req} 帧（{min_seconds} 秒 × {fps} fps）。")
        else:
            reason = (f"禁用区间占住了余量：当前使用 {use_len} 帧，最短需要 {req} 帧"
                      f"（{min_seconds} 秒 × {fps} fps），还要 {need} 帧；"
                      f"左右可用余量只有 {max_left}+{max_right} 帧"
                      f"（可用连续区间 [{a_floor}, {b_ceil})）。")
        return {
            "ok": False, "reason": reason, "required_frames": req, "source_use": use_info,
            "available_frames": max_left + max_right, "needed_frames": need,
        }

    left_add = min(max_left, need // 2)
    right_add = min(max_right, need - left_add)
    rem = need - left_add - right_add
    if rem > 0:
        extra = min(max_left - left_add, rem)
        left_add += extra
        rem -= extra
    if rem > 0:
        extra = min(max_right - right_add, rem)
        right_add += extra
        rem -= extra
    a = use_in - left_add
    b = use_out + right_add
    send_len = b - a
    return {
        "ok": True,
        "send": {"start_frame": a, "end_frame": b, "frames": send_len,
                 "start_s": round(a / fps, 6), "end_s": round(b / fps, 6),
                 "seconds": round(send_len / fps, 6)},
        "trim": {"start_frame": use_in - a, "end_frame": use_out - a, "frames": use_len,
                 "start_s": round((use_in - a) / fps, 6), "end_s": round((use_out - a) / fps, 6),
                 "seconds": round(use_len / fps, 6)},
        "source_use": use_info,
        "padding_before_frames": left_add, "padding_after_frames": right_add,
        "required_frames": req,
    }


MAX_REASON = 500
RESET_RETRIES = 3
UNKNOWN_RECEIPT = '这次请求可能已经被对方收下，但没收到回信。先别重发；过几分钟看看有没有结果。'


def is_connection_reset(exc: BaseException) -> bool:
    """网络层连接被重置（不是超时、也不是 HTTP 错误）。"""
    if isinstance(exc, ConnectionResetError):
        return True
    reason = getattr(exc, "reason", None)
    for c in (exc, reason):
        if isinstance(c, ConnectionResetError):
            return True
        text = f"{type(c).__name__ if c is not None else ''} {c}".lower()
        if any(k in text for k in ("connection reset", "connectionreseterror", "econnreset",
                                   "connection aborted", "remote end closed", "broken pipe")):
            return True
    return False


def response_reason(raw, limit: int = MAX_REASON) -> str:
    """Never quote service text, even in part: errors can echo truncated credentials."""
    text = raw[:limit].decode(errors='replace') if isinstance(raw, bytes) else str(raw or '')[:limit]
    low = text.lower()
    for markers, reason in (
        (('unauthorized', 'forbidden', 'api key', 'invalid key'), '密钥或权限有误'),
        (('face', '人脸', '正脸', 'real person', '真人', '肖像', 'portrait', '人物', 'human'), '人脸审核未通过'),
        (('sensitive', '敏感', 'privacy', '隐私', 'copyright', '版权', 'policy', '审核', 'violat'), '内容审核未通过'),
        (('rate limit', 'too many requests'), '请求过于频繁'),
        (('quota', 'insufficient', 'balance'), '请检查可用额度'),
        (('invalid param', 'bad request'), '参数有误，请检查输入'),
    ):
        if any(marker in low for marker in markers):
            return reason
    return '服务方未提供可展示的原因'


def next_step_hint(reason: str) -> str:
    """对知道的几种拒绝原因给一句下一步。"""
    low = (reason or "").lower()

    def has(*words):
        return any(w in low for w in words)

    if has("face", "人脸", "正脸", "real person", "真人", "肖像", "portrait", "人物", "human", "person"):
        return "下一步：先确认肖像授权和服务方的人物素材使用要求；不符时移除相关素材。"
    if has("sensitive", "敏感", "privacy", "隐私", "copyright", "版权", "policy", "审核", "violat"):
        return "下一步：按服务方规则检查内容、版权和隐私授权，移除不合规的素材。"
    if has("401", "403", "密钥", "unauthorized", "forbidden", "invalid api key", "invalid key", "api key"):
        return "下一步：检查这一路由的 key 变量是否配了、有没有效（doctor.py 会报缺哪个名字）。"
    if has("429", "过于频繁", "rate limit", "too many requests"):
        return "下一步：少并发、等一会儿再跑。"
    if has("status=400", "http 400"):
        return "下一步：按服务方文档检查请求参数、首帧、参考图和提示词。"
    return ""


def format_failure(label: str, status: int, raw, extra_hint: str = "") -> str:
    if status in (401, 403):
        return f'{label} HTTP {status}：请检查密钥和访问权限，先别重发。'
    return format_failure_detail(f'{label} HTTP {status}', raw, extra_hint)


def format_failure_detail(prefix: str, detail: str, extra_hint: str = "") -> str:
    reason = response_reason(detail)
    msg = f"{prefix}：{reason}" if reason else prefix
    if extra_hint:
        msg += f"\n  {extra_hint}"
    hint = next_step_hint(reason) or next_step_hint(prefix)
    if hint:
        msg += f"\n  {hint}"
    return msg


def http(method: str, url: str, headers: dict, body: bytes | None = None, timeout: float = 300) -> tuple[int, bytes]:
    """只有 GET 查询遇到连接重置才重试。没有任务号也不代表服务端没收单。"""
    host = url.split("/")[2] if "//" in url else url
    for attempt in range(RESET_RETRIES + 1):
        try:
            req = urllib.request.Request(url, method=method, data=body, headers=headers)
            try:
                response = open_provider(req, timeout=timeout)
            except urllib.error.HTTPError as error:
                response = error
            with response as f:
                if method != 'GET' and f.status >= 500:
                    raise GenError(f'HTTP {f.status}：{UNKNOWN_RECEIPT}', sent=True)
                return f.status, f.read() or b''
        except (OSError, HTTPException) as e:
            if method != 'GET':
                raise GenError(UNKNOWN_RECEIPT, sent=True) from None
            if is_connection_reset(e) and attempt < RESET_RETRIES:
                time.sleep(0.5 * (2 ** attempt))
                continue
            extra = f"（连接被重置，已重试 {RESET_RETRIES} 次）" if is_connection_reset(e) else ""
            raise GenError(f"连不上 {host}{extra}") from None
    raise GenError(f"连不上 {host}")


def jloads(b: bytes) -> dict:
    try:
        return json.loads(b or b"{}")
    except json.JSONDecodeError:
        return {"_raw": b[:300].decode(errors="replace")}


def _check_media_url(url):
    p = urlsplit(url)
    host = (p.hostname or '').lower().rstrip('.')
    if p.scheme != 'https' or not host or p.username is not None or '%' in host or '\\' in host:
        raise GenError('需要有效的 HTTPS 下载地址。', sent=True)
    invalid = GenError('下载地址指向本机或内网，已停止下载。', sent=True)
    if host == 'localhost' or host.endswith(('.localhost', '.local', '.internal')):
        raise invalid
    try:
        # Also recognize shortened IPv4 literals (e.g. 127.1).
        ip = ipaddress.ip_address(socket.inet_aton(host))
    except OSError:
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            ip = None
    if ip is not None:
        addresses = [ip]
    elif urllib.request.getproxies().get('https') and not urllib.request.proxy_bypass(p.netloc):
        return  # 代理负责解析域名；本机无 DNS 也应能用代理下载。
    else:
        addresses = [ipaddress.ip_address(addr[4][0]) for addr in
                     socket.getaddrinfo(host, p.port or 443, type=socket.SOCK_STREAM)]
        if any(_is_fake_ip(ip) for ip in addresses):
            # 一个真内网地址混在里面也照样拦，假地址本身不算数，换成公共 DNS 查到的真实地址再判。
            addresses = [ip for ip in addresses if not _is_fake_ip(ip)] + _public_addresses(host)
    if not addresses or any(not ip.is_global or ip.is_multicast for ip in addresses):
        raise invalid


# Clash 等代理的虚拟 IP 模式：系统 DNS 给每个域名回一个测速专用段里的假地址，连上以后由代理按域名转发。
# 这个地址说明不了域名在公网还是内网，所以不直接放行，改问公共 DNS（只发域名，不发完整下载地址）。
FAKE_IP_NETS = tuple(ipaddress.ip_network(net) for net in ('198.18.0.0/15', '2001:2::/48'))
PUBLIC_DNS = ('https://223.5.5.5/resolve', 'https://1.1.1.1/dns-query', 'https://8.8.8.8/resolve')


def _is_fake_ip(ip) -> bool:
    return any(ip.version == net.version and ip in net for net in FAKE_IP_NETS)


def _public_addresses(host: str) -> list:
    """域名在公共 DNS 上的全部地址；查无此名回空表。几家都问不到就报错，不当作安全。"""
    for server in PUBLIC_DNS:
        found = []
        try:
            for kind, code in (('A', 1), ('AAAA', 28)):
                req = urllib.request.Request(f'{server}?name={quote(host)}&type={kind}',
                                             headers={'Accept': 'application/dns-json'})
                with urllib.request.build_opener(_NoRedirect()).open(req, timeout=5) as f:
                    reply = json.loads(f.read(65536))
                if reply['Status'] == 3:      # NXDOMAIN：公网上没有这个名字
                    return []
                if reply['Status'] != 0:
                    raise ValueError('dns')
                found += [ipaddress.ip_address(row['data']) for row in reply.get('Answer') or []
                          if row.get('type') == code]
        except (OSError, ValueError, TypeError, KeyError, AttributeError, HTTPException):
            continue
        return found
    raise GenError('这台电脑开着代理的虚拟 IP 模式，现在查不到下载地址的真实位置，先没下载。检查网络后再取一次。', sent=True)


class _HTTPSOnly(urllib.request.HTTPRedirectHandler):
    # 沿用 urllib 的跳转次数上限，不允许 CDN 将视频重定向到 HTTP / FTP。
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_media_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _check_media(head, headers, out):
    mime = headers.get('Content-Type', '').partition(';')[0].strip().lower()
    if out.suffix.lower() == '.mp4':
        valid = head[4:8] == b'ftyp' or mime == 'video/mp4'
    else:
        valid = head.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff')) or mime in ('image/png', 'image/jpeg')
    if not valid or head.lstrip().startswith((b'<', b'{', b'[')):
        raise GenError('下载内容不是预期的图片或视频。', sent=True)


def download(url: str, out: Path, timeout: float = 300, *, max_bytes: int = 250 * 1024**2):
    """CDN requests never carry authorization. Publish only validated complete files."""
    for attempt in range(RESET_RETRIES + 1):
        part = None
        try:
            _check_media_url(url)
            out.parent.mkdir(parents=True, exist_ok=True)
            req = urllib.request.Request(url)
            with urllib.request.build_opener(_HTTPSOnly()).open(req, timeout=timeout) as f, \
                    tempfile.NamedTemporaryFile(dir=out.parent, suffix='.part', delete=False) as dst:
                part = Path(dst.name)
                headers = getattr(f, 'headers', {})
                total = 0
                while chunk := f.read(65536):
                    if not total:
                        _check_media(chunk, headers, out)
                    total += len(chunk)
                    if total > max_bytes:
                        raise GenError(f'下载文件超过 {max_bytes // 1024**2} MB 上限。', sent=True)
                    dst.write(chunk)
                if not total or int(headers.get('Content-Length', total)) != total:
                    raise GenError('下载文件为空或不完整。', sent=True)
                dst.flush()
                os.fsync(dst.fileno())
            part.replace(out)
            return
        except (OSError, ValueError, HTTPException) as exc:
            if is_connection_reset(exc) and attempt < RESET_RETRIES:
                time.sleep(0.5 * (2 ** attempt))
                continue
            raise GenError('下载失败，请检查网络和磁盘空间，不要重新创建。', sent=True) from None
        finally:
            if part:
                part.unlink(missing_ok=True)


def valid_task_id(task_id, key=None) -> bool:
    """One rule for IDs we record and IDs we accept back from the command line."""
    return (isinstance(task_id, str) and bool(re.fullmatch(r'[A-Za-z0-9._:-]{1,256}', task_id))
            and not (key and key in task_id) and not re.match(r'(?i)sk-[a-z0-9_-]{16,}', task_id))


class Ctx:
    """一次调用的上下文。key 只在这里，打印的地方只用 keyname。"""

    def __init__(self, **kw):
        self.proj: Path = kw["proj"]
        self.out: Path = kw["out"]
        self.keyname: str | None = kw.get("keyname")
        self.key: str | None = kw.get("key")
        self.timeout: float = kw.get("timeout", 900)
        self.dry: bool = kw.get("dry", True)
        self.host_name: str | None = kw.get("host_name")
        self.host: dict | None = kw.get("host")
        self.name: str = kw["name"]
        self.cap: str = kw["cap"]
        self.adapter: dict = kw["adapter"]
        self.catalog: dict = kw["catalog"]
        self.config: dict = kw.get("config") or {}
        self.resume: str | None = kw.get("resume")      # 接着等一个已创建的任务，不重发
        self.jobs: str | None = kw.get("jobs")          # jobs.json 路径（续等命令里用）
        self.config_arg: str | None = kw.get("config_arg")
        self.env_files: list[str] = list(kw.get("env_files") or [])
        self.task_id: str | None = kw.get("task_id") or self.resume
        self.on_task_id = kw.get("on_task_id")
        self.meta: dict = {}
        self.result: dict = {}
        self.uploads: dict = {}

    def task_created(self, task_id: str):
        """create 返回任务号后立刻落盘（gen.py 通过 on_task_id 写 calls.jsonl）。"""
        if not valid_task_id(task_id, self.key):
            raise GenError('服务方未返回有效的任务号。' + UNKNOWN_RECEIPT, sent=True)
        self.task_id = task_id
        if self.on_task_id:
            self.on_task_id(task_id)

    def resume_command(self, task_id: str | None = None) -> str:
        """完整的续等命令（可直接复制运行）。"""
        tid = str(task_id or self.resume or self.task_id or "<task_id>")
        parts = [str(SCRIPTS / "gen.py"), str(self.proj), str(self.jobs or "<jobs.json>"), self.name,
                 "--resume", tid]
        if self.config_arg:
            parts += ["--config", str(self.config_arg)]
        for f in self.env_files:
            parts += ["--env-file", str(f)]
        return shlex.join(parts)

    def model(self, job: dict) -> str | None:
        return configured_model(self.config, self.adapter.get('id'), self.adapter, job)
