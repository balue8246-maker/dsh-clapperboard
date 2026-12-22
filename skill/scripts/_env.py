"""doctor.py 和 gen.py 共用的钥匙 env 文件读取。

两个脚本用同一套参数、同一个默认环境变量和同一套解析规则：
  --env-file <文件>   可重复；文件每行 NAME=value 或 export NAME=value，# 开头是注释。
  默认文件：环境变量 CODETOVIDEO_ENV_FILE（也认 CTV_ENV_FILE）指定的文件。
进程环境变量优先，其次按文件出现顺序先读到的值优先；只读进本进程，不打印内容、不写日志。
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

ENV_FILE_ENV = "CODETOVIDEO_ENV_FILE"
ENV_FILE_ENV_ALIASES = ("CTV_ENV_FILE",)

KEY_HELP = """
钥匙变量对应（写进 --env-file 的文件里，每行 NAME=value 或 export NAME=value）：
  mopass:* 还需要网关地址：负责人在板子的「模型」里填；启动进程的环境里设了 MOPASS_BASE_URL 就以它为准（不读项目或 env 文件中的地址）
  mopass:image    读 MOPASS_IMAGE_AUTH，没有时回落到 MOPASS_API_KEY
  mopass:seedance / mopass:happywan 读 MOPASS_VIDEO_AUTH，没有时回落到 MOPASS_API_KEY
  mopass:h3 读 MOPASS_API_KEY
  ark:* 读 ARK_API_KEY；openai:* 读 OPENAI_API_KEY；openrouter:* 读 OPENROUTER_API_KEY；elevenlabs:* 读 ELEVENLABS_API_KEY
env 文件：doctor.py 和 gen.py 共用 --env-file <文件>（可重复）；默认文件可用环境变量 CODETOVIDEO_ENV_FILE 指定（也认 CTV_ENV_FILE）。
进程环境变量优先，其次按文件出现顺序先读到的值优先；只读进本进程，不打印内容、不写日志。
"""


def tilde(p: str) -> str:
    home = str(Path.home())
    return "~" + p[len(home):] if p == home or p.startswith(home + "/") else p


def default_env_files() -> list[str]:
    out = []
    for name in (ENV_FILE_ENV, *ENV_FILE_ENV_ALIASES):
        v = os.environ.get(name, "").strip()
        if v:
            out.append(v)
    return out


def resolve_env_files(cfg: dict | None, extra: list[str] | None = None) -> list[str]:
    """配置 env_files → 命令行 --env-file → 环境变量指定的默认文件；按解析后的路径去重。"""
    items = list((cfg or {}).get("env_files") or []) + list(extra or []) + default_env_files()
    out, seen = [], set()
    for f in items:
        if not isinstance(f, str) or not f.strip():
            continue
        key = str(Path(f).expanduser().resolve())
        if key in seen:
            continue
        seen.add(key)
        out.append(f)
    return out


def config_env_files(cfg: dict | None, extra: list[str] | None = None) -> list[str]:
    """--init 写进配置的 env_files（用 ~ 缩短，去重，含命令行和环境变量默认文件）。"""
    return [tilde(f) for f in resolve_env_files(cfg, extra)]


def read_env_file(p: Path) -> dict:
    out = {}
    for line in Path(p).read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        m = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$", line)
        if m:
            v = m.group(2).strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
                v = v[1:-1]
            out[m.group(1)] = v
    return out


def child_env(source=None):
    """External tools use OS context, not the panel, env files or provider credentials."""
    keep = {'HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR',
            'TMP', 'TEMP', 'SYSTEMROOT', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
            'SSH_AUTH_SOCK', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'SSL_CERT_FILE',
            'SSL_CERT_DIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'CTV_CODEX_WAIT'}
    return {k: v for k, v in (os.environ if source is None else source).items() if k.upper() in keep}


# ------------------------------------------------------------------ 网关地址：密钥发往哪里
# 地址决定密钥交给谁，所以只有两个来处：启动进程的环境，或负责人在板子上看清域名、点过确认的那一个。
# 项目文件和 env 文件写了也不算：片子文件夹是别人能给的，不能让它挑密钥发往哪里。
GATEWAY = "MOPASS_BASE_URL"


def _panel() -> Path:
    return Path.home() / ".config/codetovideo/panel"


# 一个进程只认一次：地址和密钥是一对，出片要等好几分钟，中途板子上换了地址，也不能拿手里的旧密钥去新地址。
_record: tuple[Path, dict] | None = None      # 读到的那份记录
_task: str | None = None                      # 续等以前的任务时：创建它的那个地址
_withheld: set[str] = set()                   # 有值、但说不清归不归这个地址，所以没发的变量名


def panel_gateway(fresh: bool = False) -> dict:
    """板子存的那份：{"value": 地址, "keys": {密钥指纹: 这把密钥归哪个地址}, "seen": [确认过的地址]}。host/models.js 写，只存指纹。
    读过一次就不再读；load_env 会重读，好让密钥和地址出自同一时刻。"""
    global _record
    path = _panel() / (GATEWAY + ".json")
    if fresh or _record is None or _record[0] != path:
        try:
            d = json.loads(path.read_text())
        except (OSError, ValueError):
            d = None
        _record = path, d if isinstance(d, dict) else {}
    return _record[1]


def gateway() -> tuple[str, str | None]:
    """(地址, 从哪来：task / env / panel / None)。环境里设了就以它为准，写错了也不悄悄换成板子上的。"""
    if _task:
        return _task, "task"
    if value := os.environ.get(GATEWAY, ""):
        return value, "env"
    value = panel_gateway().get("value")
    return (value, "panel") if isinstance(value, str) and value else ("", None)


def withheld(names) -> bool:
    return any(n in _withheld for n in names or [])


def key_tag(value: str) -> str:
    """密钥的指纹，只用来认「是不是同一把」（host/models.js 的 keyTag 同一个算法）。"""
    return hashlib.sha256(("cb-gateway-key-v1:" + value.strip()).encode()).hexdigest()


def parse_gateway(text: str) -> tuple[str | None, str]:
    """他粘贴的一行 → (规整后的地址, "")，或 (None, 哪里不对)。"""
    text = text.strip()
    if "://" not in text:
        text = "https://" + text
    try:
        p = urlsplit(text)
        host, port = (p.hostname or "").lower(), p.port
    except ValueError:
        return None, "gateway_bad"
    if p.scheme.lower() != "https":
        return None, "gateway_https"
    if p.username is not None or p.password is not None or "\\" in text or not host.isascii():
        return None, "gateway_bad"
    # 别人给的地址常带 /v1：普通路径直接去掉，只留域名，存之前还会亮给他确认。别的写法不猜。
    if not re.fullmatch(r"(/[A-Za-z0-9][A-Za-z0-9._~-]*)*/?", p.path) or "?" in text or "#" in text:
        return None, "gateway_path"
    if port == 0 or len(host) > 253 or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", x) for x in host.split(".")):
        return None, "gateway_bad"
    return f"https://{host}" + (f":{port}" if port not in (None, 443) else ""), ""


def _sign(origin: str, task_id: str, key: str) -> str:
    return hmac.new(key.strip().encode(), f"cb-gateway-task-v1:{origin}:{task_id}".encode(), hashlib.sha256).hexdigest()


def note_task(path: Path, task_id: str, origin: str, key: str) -> None:
    """任务一创建就记下它在哪个地址、用哪把密钥（只存签名）：换了地址以后，花过钱的片子还取得回来。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a", encoding="utf-8") as f:
        f.write(json.dumps(dict(task_id=task_id, origin=origin, sign=_sign(origin, task_id, key))) + "\n")


def use_task_pair(path: Path, task_id: str, env: dict, held: dict, now: str | None) -> bool:
    """续等：这个进程改用创建那个任务的地址和密钥。没记过、或地址没换过就照常；那把密钥找不到了 → False，什么都别发。
    地址只在签名对得上时才用：签名要有那把密钥才算得出来，别人改了这个文件，也指不走密钥。"""
    global _task
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return True
    notes = []
    for line in lines:
        try:
            d = json.loads(line)
            if d["task_id"] == task_id:
                notes.append((str(d["origin"]), str(d["sign"])))
        except (ValueError, KeyError, TypeError):
            continue
    names = _catalog_names()[1]
    have = {n: [v for v in [env.get(n, ""), *held.get(n, [])] if v.strip()] for n in names}
    for origin, sign in reversed(notes):
        for value in dict.fromkeys(v for vs in have.values() for v in vs):
            if hmac.compare_digest(_sign(origin, task_id, value), sign):
                for n in names:
                    env.pop(n, None)
                    if value in have[n]:
                        env[n] = value
                _task = origin
                return True
    return not notes or notes[-1][0] == now


def _catalog_names() -> tuple[set, set]:
    """(目录里登记的全部密钥变量名, 其中发往网关的)"""
    ps = json.loads(Path(__file__).with_name("capabilities.json").read_text())["providers"]
    names = lambda ads: {n for a in ads for n in (a.get("env") or []) + (a.get("env_all") or [])}
    return names(a for p in ps.values() for a in p["adapters"].values()), names(ps["mopass"]["adapters"].values())


def load_env(cfg: dict | None, extra: list[str] | None = None, *, sources=None, held=None) -> tuple[dict, list[tuple[str, bool]]]:
    """进程环境优先；再按顺序读配置 env_files、--env-file 和环境变量默认文件（只读进本进程）。
    返回 (env, [(文件, 在不在)])，不返回值。
    地址是板子上填的时，只用归这个地址的网关密钥：换了地址，旧密钥不会自己跟过去；换过以后，说不清归谁的也不用。
    没用上的值记进 held（名字 → 值）。"""
    global _task, _withheld
    _task = None
    env, seen = dict(os.environ), []
    names, gated = _catalog_names()
    found = {n: [(env[n], "env")] for n in gated if n in env}
    for f in resolve_env_files(cfg, extra):
        p = Path(f).expanduser()
        ok = p.is_file()
        seen.append((f, ok))
        for k, v in (read_env_file(p) if ok else {}).items():
            if k in gated:
                found.setdefault(k, []).append((v, "file"))
            env.setdefault(k, v)
    # Board credentials are last, never shell syntax. Don't inject arbitrary names
    # from the directory into provider subprocesses, or pass filenames to remote hosts.
    used = {n: "env" if n in os.environ else "file" for n in names if n in env}
    for name in names:
        if name in env and name not in gated:
            continue
        try:
            d = json.loads((_panel() / (name + ".json")).read_text())
            value, was = d["value"], d.get("was") or []
        except (FileNotFoundError, NotADirectoryError):
            continue
        except (ValueError, KeyError, TypeError):
            if name in env:
                continue
            raise
        if name in gated:
            found.setdefault(name, []).extend((v, "panel") for v in [value, *was])
        else:
            env[name], used[name] = value, "panel"
    # 地址最后才读：板子先记密钥归谁、再存密钥，这样手里每一把都查得到归属。
    record = panel_gateway(fresh=True)
    address, chosen = gateway()
    owner = record.get("keys") or {}
    unknown = None if moved(record) else address
    fits = lambda v: chosen != "panel" or not v.strip() or owner.get(key_tag(v), unknown) == address
    held = {} if held is None else held
    for name, got in found.items():
        env.pop(name, None)
        used.pop(name, None)
        if pick := next((x for x in got if fits(x[0])), None):
            env[name], used[name] = pick
        if rest := [v for v, _ in got if v.strip() and (not pick or v != pick[0])]:
            held[name] = rest
    _withheld = {n for n in held if n not in env}
    if sources is not None:
        sources.update({n: src for n, src in used.items() if env[n].strip()})
    return env, seen


def moved(record: dict) -> bool:
    """换过地址没有。换过以后，没记归属的密钥说不清是给谁的。"""
    return len(record.get("seen") or []) > 1


def add_env_file_argument(ap) -> None:
    ap.add_argument("--env-file", action="append", default=[], metavar="<文件>",
                    help="读 key 的 env 文件（可重复）；默认文件可用环境变量 CODETOVIDEO_ENV_FILE 指定；"
                         "只读进本进程，不打印内容")
