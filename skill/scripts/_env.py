"""doctor.py 和 gen.py 共用的钥匙 env 文件读取。

两个脚本用同一套参数、同一个默认环境变量和同一套解析规则：
  --env-file <文件>   可重复；文件每行 NAME=value 或 export NAME=value，# 开头是注释。
  默认文件：环境变量 CODETOVIDEO_ENV_FILE（也认 CTV_ENV_FILE）指定的文件。
进程环境变量优先，其次按文件出现顺序先读到的值优先；只读进本进程，不打印内容、不写日志。
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

ENV_FILE_ENV = "CODETOVIDEO_ENV_FILE"
ENV_FILE_ENV_ALIASES = ("CTV_ENV_FILE",)

KEY_HELP = """
钥匙变量对应（写进 --env-file 的文件里，每行 NAME=value 或 export NAME=value）：
  mopass:* 还需要在启动进程的环境中设置 MOPASS_BASE_URL（可信 HTTPS 网关，仅主机和可选端口；不读项目或 env 文件中的地址）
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


def load_env(cfg: dict | None, extra: list[str] | None = None, *, sources=None) -> tuple[dict, list[tuple[str, bool]]]:
    """进程环境优先；再按顺序读配置 env_files、--env-file 和环境变量默认文件（只读进本进程）。
    返回 (env, [(文件, 在不在)])，不返回值。"""
    env = dict(os.environ)
    files = resolve_env_files(cfg, extra)
    seen = []
    for f in files:
        p = Path(f).expanduser()
        ok = p.is_file()
        seen.append((f, ok))
        if ok:
            for k, v in read_env_file(p).items():
                env.setdefault(k, v)
    # Board credentials are last, never shell syntax. Don't inject arbitrary names
    # from the directory into provider subprocesses, or pass filenames to remote hosts.
    panel = Path.home() / '.config/codetovideo/panel'
    if panel.is_dir() or sources is not None:
        catalog = json.loads(Path(__file__).with_name('capabilities.json').read_text())
        names = {n for p in catalog['providers'].values() for a in p['adapters'].values()
                 for n in (a.get('env') or []) + (a.get('env_all') or [])}
        for name in names:
            source = 'env' if name in os.environ else 'file'
            if name not in env:
                try:
                    value = json.loads((panel / (name + '.json')).read_text())['value']
                except FileNotFoundError:
                    continue
                env[name] = value
                source = 'panel'
            if sources is not None and env[name].strip():
                sources[name] = source
    return env, seen


def add_env_file_argument(ap) -> None:
    ap.add_argument("--env-file", action="append", default=[], metavar="<文件>",
                    help="读 key 的 env 文件（可重复）；默认文件可用环境变量 CODETOVIDEO_ENV_FILE 指定；"
                         "只读进本进程，不打印内容")
