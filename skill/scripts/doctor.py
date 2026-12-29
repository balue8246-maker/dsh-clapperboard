#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""doctor.py — CodeToVideo 开工第 0 步：按能力自检，报缺口；--init 生成本机路由配置。

用法：
  doctor.py [--film promo[,3d,voice,ui,code]] [--need cap1,cap2] [--probe] [--host <配置里的主机>] [--verbose] [--json out.json]
  doctor.py --init [--env-file F]... [--hosts-json '<JSON>'|文件] [--taste 名] [--force] [--config PATH]

判断按能力类型：一项能力只要有任一可用供应商就算「有」（当前路由 + 备用），同类别的没配不算缺口；
  「部分」= 有供应商但缺关键子能力（写清缺什么、影响哪步、有没有绕法）；
  「缺」= 一个能用的都没有，才列进缺口：先说配好的那条差哪一步、怎么补，再给 2–3 个可选供应商（配什么变量、去哪拿、适配器状态）。
  差哪一步的说法和「不补会怎样、补了好在哪」都写在 capabilities.json（gaps、owner），板子的「模型」用同一份。
退出码：0 = 必配能力齐（建议级缺口照样列出）；2 = 有必配缺口（promo 要的先配好再开工；只是 voice 等附加片型带进来的，
片子用不到就去掉那一项重跑）；1 = 用法或环境错误。

--probe   只打 capabilities.json 白名单里的免费 GET（列模型 / 查账户 / 本地 health），而且只在有 key 时打；
          可选 Mopass 网关只查询模型列表，不探测生成权限。
--host    本地项（ffmpeg、uv、字体、blender、node、codex 登录、whisper 权重、ACE-Step、ComfyUI）改在配置 hosts.<名> 上检测
          （通过 hosts.<名>.run 执行一小段只读检测脚本）；key 和 API 供应商仍按本机。
          路由里写了 @<主机> 的（codex-cli、whisper、acestep…），不加 --host 也会去那台查一下。连不上和没装分开说。
--verbose 每项能力下列出所有供应商的明细：状态、key 变量有没有、探测结果、最近一次实测。
--init    按检测结果写本机配置（默认 ~/.config/codetovideo/config.json；已存在就只打印 diff，--force 才写，写之前先备份）。
          配过的路线和别的设置都保留；走不通的路线不删，在 not_working 里注明为什么。
          路由排序：tested > implemented > 目录顺序。env 文件、主机靠参数给（技能不内置任何一台机器的私有配置）。
输出不含任何 key 的值：只写变量名和「有/没有」。
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import io
import difflib
import json
import os
import re
import shlex
import socket
import subprocess
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
try:
    import fcntl  # noqa: F401
except ImportError:
    raise SystemExit('这一版只支持 Mac。这台电脑是 Windows，暂时用不了。') from None
import gen  # noqa: E402
from _env import (KEY_HELP, add_env_file_argument, child_env, config_env_files, gateway, key_tag, load_env,  # noqa: E402
                  moved, panel_gateway, parse_gateway, withheld)
from providers.common import GenError, _check_media_url, key_for, mopass_origin, mopass_setup  # noqa: E402
from providers.mopass import access_tag  # noqa: E402
from providers.common import (RUNNABLE, STATUS_RANK, alternatives, effective_status,  # noqa: E402
                              apply_custom_adapters, configured_model, env_status, expand_film, free_get, label, load_catalog, load_config,
                              missing_paths, parse_route, read_verified, route_entries, verified_path,
                              verified_record)

ACE_GUESSES = ["~/.local/share/ace-step/ACE-Step-1.5", "~/ACE-Step-1.5", "~/ACE-Step", "~/ace-step", "~/code/ACE-Step-1.5", "~/src/ACE-Step-1.5",
               "~/opt/ACE-Step-1.5", "~/scratch/ACE-Step-1.5"]
FONT_GUESSES = ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
                "/System/Library/Fonts/STHeiti Medium.ttc", "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
                "/Library/Fonts/Arial Unicode.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"]
FF_FILTERS = ["drawtext", "subtitles", "ass", "loudnorm", "ebur128", "xfade"]
FF_ENCODERS = ["libx264", "prores", "prores_ks", "prores_videotoolbox", "h264_videotoolbox", "hevc_videotoolbox"]
WHISPER_GUESSES = ["~/models/whisper-large-v3-turbo"]   # mlx 格式权重目录（refscan / asr.py 用）
PER_HOST_NEEDS = ("codex_login", "acestep", "whisper")


# ------------------------------------------------------------------ 本地项检测（同一段脚本，本机或远端跑）
def detect_script(cfg: dict | None) -> str:
    ace = [((cfg or {}).get("paths") or {}).get("acestep")] + ACE_GUESSES
    ace = [a.replace("~", "$HOME", 1) if a.startswith("~") else a for a in ace if a]
    ace_arr = " ".join(f'"{a}"' if a.startswith("$HOME") else shlex.quote(a) for a in ace)
    fonts = " ".join(shlex.quote(f) for f in FONT_GUESSES)
    wm = [((cfg or {}).get("paths") or {}).get("whisper_model")] + [h.get("whisper_model") for h in
                                                                    ((cfg or {}).get("hosts") or {}).values()] + WHISPER_GUESSES
    wm = list(dict.fromkeys(x for x in wm if x))
    blender = shlex.quote(load_catalog()["capabilities"]["local.blender"]["version"])
    wm_arr = " ".join(f'"{x.replace("~", "$HOME", 1)}"' if x.startswith("~") else shlex.quote(x) for x in wm)
    return "\n".join([
        "export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/bin:$PATH",
        "p(){ printf '%s=%s\\n' \"$1\" \"$2\"; }",
        "p host \"$(hostname -s 2>/dev/null || hostname)\"",
        "F=$(command -v ffmpeg); p ffmpeg \"$F\"",
        "if [ -n \"$F\" ]; then",
        "  p ffmpeg_ver \"$(ffmpeg -version 2>/dev/null | head -1 | awk '{print $3}')\"",
        "  FL=\" $(ffmpeg -hide_banner -filters 2>/dev/null | awk '{print $2}' | tr '\\n' ' ') \"",
        "  EN=\" $(ffmpeg -hide_banner -encoders 2>/dev/null | awk '{print $2}' | tr '\\n' ' ') \"",
        f"  o=''; for f in {' '.join(FF_FILTERS)}; do case \"$FL\" in *\" $f \"*) o=\"$o$f,\";; esac; done; p ff_filters \"$o\"",
        f"  o=''; for e in {' '.join(FF_ENCODERS)}; do case \"$EN\" in *\" $e \"*) o=\"$o$e,\";; esac; done; p ff_encoders \"$o\"",
        "fi",
        "p uv \"$(command -v uv)\"",
        'for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$(command -v google-chrome)"; do [ -x "$c" ] && { p chrome yes; break; }; done',
        "PY=$(command -v python3); p python3 \"$PY\"",
        "if [ -n \"$PY\" ]; then \"$PY\" -c 'import numpy, cv2, PIL, librosa' 2>/dev/null && p pymods ok || p pymods missing; fi",
        f"font=''; for f in {fonts}; do [ -f \"$f\" ] && {{ font=\"$f\"; break; }}; done",
        "if [ -z \"$font\" ] && command -v fc-list >/dev/null 2>&1; then font=$(fc-list :lang=zh file 2>/dev/null | head -1 | sed 's/: *$//'); fi",
        "p font \"$font\"",
        # 「高阶功能」关着就当没有；开着先用它下的那份，再用机器上原有的（host/extras.js 同一个顺序）。
        "B=''; case \"$(tr -d ' \\n' < \"$HOME/.config/codetovideo/extras.json\" 2>/dev/null)\" in *'\"blender\":false'*) ;; *) "
        f"for b in \"$HOME/.cache/clapperboard/blender/{blender}/Blender.app/Contents/MacOS/Blender\" /Applications/Blender.app/Contents/MacOS/Blender \"$(command -v blender)\"; do "
        "[ -x \"$b\" ] && { B=\"$b\"; break; }; done;; esac; p blender \"$B\"",
        "p node \"$(command -v node)\"",
        "C=$(command -v codex); p codex \"$C\"",
        "if [ -n \"$C\" ]; then H=$(perl -e 'alarm($ENV{CTV_CODEX_WAIT}||8); exec @ARGV' codex login --help 2>/dev/null); hc=$?; if [ $hc -eq 142 ]; then p codex_login timeout; elif printf %s \"$H\" | grep -q status; then perl -e 'alarm($ENV{CTV_CODEX_WAIT}||20); exec @ARGV' codex login status >/dev/null 2>&1; rc=$?; if [ $rc -eq 0 ]; then p codex_login yes; elif [ $rc -eq 142 ]; then p codex_login timeout; else p codex_login no; fi; else p codex_login unknown; fi; fi",
        "p mlx_whisper \"$(command -v mlx_whisper)\"",
        "p whisper_cli \"$(command -v whisper-cli)\"",
        "p arch \"$(uname -m)\"",
        f"WM=({wm_arr}); m=''; for d in \"${{WM[@]}}\"; do [ -f \"$d/weights.safetensors\" -o -f \"$d/weights.npz\" ] && {{ m=\"$d\"; break; }}; done; p whisper_model \"$m\"",
        "p say \"$(command -v say)\"",
        f"ACE=({ace_arr}); a=''; for d in \"${{ACE[@]}}\"; do [ -d \"$d\" ] && {{ a=\"$d\"; break; }}; done; [ -z \"$a\" ] && a=$(command -v acestep); p acestep \"$a\"",
        "p comfyui \"$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8188/system_stats 2>/dev/null)\"",
    ]) + "\n"


def parse_det(text: str) -> dict:
    d = {}
    for line in text.splitlines():
        k, sep, v = line.partition("=")
        if sep and k.replace("_", "").isalnum():
            d[k] = v.strip()
    d["ff_filters"] = [x for x in d.get("ff_filters", "").split(",") if x]
    d["ff_encoders"] = [x for x in d.get("ff_encoders", "").split(",") if x]
    return d


# 板子给整次自检 45 秒；一台主机卡住时要留得出时间把别的结果说完。
def detect(cfg: dict | None, host: str | None = None, timeout: float = 30) -> dict:
    script = detect_script(cfg)
    if not host:
        try:
            out = subprocess.run(["bash"], input=script, env=child_env(), capture_output=True, text=True, timeout=timeout).stdout
        except subprocess.TimeoutExpired as e:   # 某个程序一问就不回：已经查到的照用，没查到的当没有，不让整次自检崩掉
            out = e.stdout or ""
            out = out.decode("utf-8", "replace") if isinstance(out, bytes) else out
        d = parse_det(out)
        d["_where"] = "本机"
        return d
    h = ((cfg or {}).get("hosts") or {}).get(host)
    if not h or not h.get("run"):
        raise SystemExit(f"配置里没有 hosts.{host}.run。先在配置里写这台主机怎么执行命令（见 templates/ctv.config.example.json）。")
    b64 = base64.b64encode(script.encode()).decode()
    cmd = f"{h['run']} {shlex.quote(f'echo {b64} | base64 -d | bash')}"
    try:
        # 标准输入要断开：连主机的命令可能先把它读完再走，而板子启动脚本时给的是一根不关的管道，会一直等到超时。
        r = subprocess.run(["bash", "-c", cmd], env=child_env(), stdin=subprocess.DEVNULL, capture_output=True, text=True,
                           timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"_where": host, "_error": f"{timeout:.0f}s 没回应"}
    d = parse_det(r.stdout)
    d["_where"] = host
    if "host" not in d:
        d["_error"] = f"远端自检失败（退出码 {r.returncode}），请检查远端登录状态和网络。"
    return d


def detect_hosts(cfg: dict | None, names, known: dict) -> dict:
    """路由里写到的主机各查一遍，同时查。没写怎么连的不去查，和「连不上」是两回事。"""
    out = dict(known)
    todo = []
    for h in sorted(set(names) - set(known)):
        if (((cfg or {}).get("hosts") or {}).get(h) or {}).get("run"):
            todo.append(h)
        else:
            out[h] = {"_where": h, "_error": "配置里没写怎么连", "_unset": True}
    if todo:
        with ThreadPoolExecutor(len(todo)) as pool:
            out.update(zip(todo, pool.map(lambda h: detect(cfg, h), todo)))
    return {h: out[h] for h in sorted(out)}


# ------------------------------------------------------------------ 评估
def local_cap(cap: str, det: dict, cat: dict) -> dict:
    """本地能力 → {state: 有/部分/缺, note, missing_key:[(子能力, 说明)]}。"""
    c = cat["capabilities"][cap]
    if det.get("_error"):
        return dict(state="缺", note=f"{det['_where']} 检测失败：{det['_error']}", missing_key=[], fix=c.get("install"))
    if cap == "local.ffmpeg":
        if not det.get("ffmpeg"):
            return dict(state="缺", note="没有 ffmpeg", missing_key=[], fix=c.get("install"))
        have = set(det["ff_filters"]) | set(det["ff_encoders"])
        if "ass" in have:
            have.add("libass")
        if have & {"prores", "prores_ks", "prores_videotoolbox"}:
            have.add("prores")
        if have & {"h264_videotoolbox", "hevc_videotoolbox", "prores_videotoolbox"}:
            have.add("videotoolbox")
        miss_key = [(s, v) for s, v in c["subcaps"].items() if v.get("key") and s not in have]
        miss_soft = [s for s, v in c["subcaps"].items() if not v.get("key") and s not in have]
        note = f"ffmpeg {det.get('ffmpeg_ver', '?')}" + (f"；没有 {'/'.join(miss_soft)}（文字用 PIL 画）" if miss_soft else "")
        return dict(state="部分" if miss_key else "有", note=note, missing_key=miss_key, fix=c.get("install"))
    if cap == "local.python":
        if det.get("uv"):
            return dict(state="有", note="uv（脚本用 uv run --script 自带依赖）", missing_key=[])
        if det.get("python3") and det.get("pymods") == "ok":
            return dict(state="有", note="python3 带 numpy/opencv/pillow/librosa", missing_key=[])
        return dict(state="缺", note="没有 uv，python3 也缺 numpy/opencv/pillow/librosa", missing_key=[], fix=c.get("install"))
    if cap == "local.text":
        f = det.get("font")
        return dict(state="有" if f else "缺", note=Path(f).name if f else "找不到 CJK 字体", missing_key=[], fix=c.get("install"))
    if cap == "local.blender":
        b = det.get("blender")
        return dict(state="有" if b else "缺", note=b or "「高阶功能」里的「产品镜头不走样」没打开", missing_key=[], fix=c.get("install"))
    if cap == "local.node":
        n = det.get("node")
        return dict(state="有" if n else "缺", note=n or "没有 node", missing_key=[], fix=c.get("install"))
    if cap == "local.codex":
        if not det.get("codex"):
            return dict(state="缺", note="没有 codex 命令", missing_key=[], fix=c.get("install"))
        lg = det.get("codex_login")
        return dict(state="有" if lg == "yes" else "缺", note={"yes": "codex 已登录", "no": "codex 没登录",
                    "unknown": "这版 codex 没有 login status 子命令",
                    "timeout": "codex login status 20 秒没返回，当没登录处理"}.get(lg, "?"), missing_key=[], fix=c.get("install"))
    raise KeyError(cap)


def needs_ok(need: str | None, det: dict) -> tuple[bool, str]:
    if not need:
        return True, ""
    if det.get("_error"):
        return False, f"{det['_where']} {'' if det.get('_unset') else '连不上，没法确认装没装：'}{det['_error']}"
    w = det.get("_where", "本机")
    if need == "codex_login":
        lg = det.get("codex_login")
        return (lg == "yes"), {"yes": f"{w} codex 已登录", "no": f"{w} codex 没登录", "timeout": f"{w} codex login status 20 秒没返回"}.get(lg, f"{w} 没有 codex")
    if need == "whisper":     # refscan 的转写只走 asr.py：uv + Apple Silicon + mlx 格式权重
        m = det.get("whisper_model")
        if m and det.get("uv") and det.get("arch") == "arm64":
            return True, f"{w} mlx-whisper {Path(m).name}（asr.py：silero-vad 人声门 + 逐字时间戳）"
        miss = [x for x, ok in (("mlx whisper 权重（" + "/".join(WHISPER_GUESSES) + " 或配置 whisper_model）", m),
                                ("uv", det.get("uv")), ("Apple Silicon", det.get("arch") == "arm64")) if not ok]
        return False, f"{w} 缺 " + "、".join(miss)
    if need == "acestep":
        p = det.get("acestep")
        return bool(p), (f"{w} {p}" if p else f"{w} 没找到 ACE-Step（常见位置和配置 paths.acestep 都没有）")
    if need == "say":
        return bool(det.get("say")), (f"{w} 有 say" if det.get("say") else f"{w} 没有 say")
    if need == "comfyui":
        return det.get("comfyui") == "200", (f"{w} ComfyUI 在跑" if det.get("comfyui") == "200" else f"{w} 127.0.0.1:8188 没有 ComfyUI")
    return False, f"未知前提 {need}"


def needs_step(need: str | None, det: dict) -> str:
    """needs_ok 不通过时，差的是哪一步（capabilities.json 的 gaps）。"""
    if det.get("_error"):
        return "host_unset" if det.get("_unset") else "host_down"
    if need == "codex_login" and det.get("codex"):
        return "login" if det.get("codex_login") == "no" else "slow"
    return "not_running" if need == "comfyui" else "not_installed"


def short_name(cat, aid: str) -> str:
    """这一家叫什么（host/models.js 的 shortName 同一个取法）。"""
    p = cat["providers"][cat["adapters"][aid]["provider"]] if aid in cat["adapters"] else {}
    return p.get("short") or (p.get("name") or aid).split("（")[0].strip()


def fill_words(text: str, **kw) -> str:
    for k, v in kw.items():
        text = text.replace("{" + k + "}", str(v or ""))
    return re.sub(r"(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])", "", text)      # 「火山方舟 的密钥」→「火山方舟的密钥」


def gap_of(cat, j: dict) -> dict:
    """一条走不通的路线 → 差哪一步、怎么补。"""
    words, name, host = cat["gaps"][j["step"]], short_name(cat, j["id"]), j["host"]
    kw = dict(p=name, h=host or "这台电脑", need=j.get("need"))
    return dict(step=j["step"], provider=j["provider"], name=name, host=host, need=j.get("need") or None, routes=[j["label"]],
                say=fill_words(words["say"], **kw), fix=fill_words(words["fix"], **kw),
                install=cat["adapters"].get(j["id"], {}).get("install") if j["step"] == "not_installed" else None)


def gaps_of(cat, js: list[dict]) -> list[dict]:
    """同一家差同一步的并成一条；离能用最近的在前（密钥在、只差地址的，排在要申请新密钥的前面）。"""
    out = []
    for g in (gap_of(cat, j) for j in js):
        same = next((x for x in out if x["say"] == g["say"]), None)
        if same:
            same["routes"] += [r for r in g["routes"] if r not in same["routes"]]
        else:
            out.append(g)
    order = list(cat["gaps"])
    return sorted(out, key=lambda g: order.index(g["step"]))


def instances(cat, cfg, cap, hosts_det: dict, where: str = "本机") -> list[tuple[str, str | None, bool]]:
    """覆盖该能力的 (适配器, 主机, 是否间接)。支持多主机的工具按主机列出。"""
    out = []
    for aid, ad in cat["adapters"].items():
        direct = cap in ad["caps"]
        indirect = cap in (ad.get("indirect") or {})
        if not (direct or indirect):
            continue
        if ad.get("needs") in PER_HOST_NEEDS or ad.get("per_host"):
            hs = list(hosts_det)
            if where not in hs:          # --host H 时“本机”就是 H，和 @H 是同一份，不重复列
                out.append((aid, None, not direct))
            out += [(aid, h, not direct) for h in hs]
        else:
            out.append((aid, None, not direct))
    return out


def judge(cat, cfg, env, aid, host, det_main, hosts_det, probes, verified, cap=None) -> dict:
    ad = cat["adapters"].get(aid)
    if not ad or cap is not None and cap not in ad["caps"] and cap not in (ad.get("indirect") or {}):
        return dict(id=aid, host=host, label=label(aid, host), provider=(ad or {}).get("provider"), status="unknown", keys=[],
                    probe=None, verified=None, usable=False, step="unknown", why="目录里没有它" if not ad else f"它不管 {cap}")
    st = effective_status(ad, verified, cap)
    ok_env, have, miss = env_status(ad, env)
    names = (ad.get("env") or []) + (ad.get("env_all") or [])
    keys = [(n, n in have) for n in names]
    r = dict(id=aid, host=host, label=label(aid, host), provider=ad["provider"], status=st,
             keys=keys, probe=probes.get(ad["provider"]), verified=verified_record(ad, verified, cap),
             usable=False, step="", why="")
    if st == "catalog":
        r.update(step="no_adapter", why="只有目录信息，要先写适配器")
        return r
    if not ok_env:
        if ad["provider"] == "mopass" and not mopass_origin():
            r["step"] = "gateway_env" if gateway()[1] == "env" else "gateway" if have else "gateway_key"
        elif not have and withheld(names):
            r["step"] = "key_new"
        else:
            r.update(step="key_part" if have else "key", need="、".join(n for n in names if n not in have))
        r["why"] = miss
        return r
    mp = missing_paths(ad)
    if mp:
        r.update(step="file", need="、".join(mp), why="缺 " + ", ".join(mp))
        return r
    det = (hosts_det.get(host) or {"_where": host, "_error": "配置里没写怎么连", "_unset": True}) if host else det_main
    ok, why = needs_ok(ad.get("needs"), det)
    if det.get("_unset"):
        ok, why = False, f"配置里没写怎么连 {host}"
    if not ok:
        r.update(step=needs_step(ad.get("needs"), det), why=why)
        return r
    pr = r["probe"]
    if pr and pr[0] == "bad_key":
        r.update(step="key_bad", why=pr[1])
        return r
    r["usable"], r["why"] = True, why or ("手动" if st == "manual" else "key 齐" if names else "")
    return r


def order_key(cat, r, route_pos):
    return (route_pos.get(r["label"], route_pos.get(r["id"], 999)), STATUS_RANK.get(r["status"], 9),
            list(cat["adapters"]).index(r["id"]), r["host"] or "")


def evaluate(cat, cfg, env, level, det_main, hosts_det, probes, verified) -> list[dict]:
    rows = []
    for cap, c in cat["capabilities"].items():
        row = dict(cap=cap, name=c["name"], level=level[cap])
        if c.get("local"):
            row.update(local_cap(cap, det_main, cat), kind="local", providers=[])
            rows.append(row)
            continue
        check = lambda host: hosts_det.get(host, {}) if host else det_main
        plan = list(gen.candidates(cat, cfg, env, cap, check)[0])
        ents = [(aid, host) for aid, host, _ in plan]
        route_pos = {}
        for i, (aid, h) in enumerate(ents):
            route_pos.setdefault(label(aid, h), i)
        js = []
        for aid, host, ind in instances(cat, cfg, cap, hosts_det, det_main.get("_where", "本机")):
            j = judge(cat, cfg, env, aid, host, det_main, hosts_det, probes, verified, cap)
            j["indirect"] = ind
            if ind:
                j["how"] = cat["adapters"][aid]["indirect"][cap]["how"]
            js.append(j)
        # 本机那份不可用、远端那份可用的（codex 登录、whisper 权重），明细里只留有用的那条
        js = [j for j in js if not (j["host"] is None and (cat["adapters"][j["id"]].get("needs") in PER_HOST_NEEDS
                                                           or cat["adapters"][j["id"]].get("per_host"))
                                    and not j["usable"] and any(k["id"] == j["id"] and k["usable"] for k in js))]
        js.sort(key=lambda r: order_key(cat, r, route_pos))
        use = [j for j in js if j["usable"]]
        limited = bool(((cfg or {}).get('routes') or {}).get(cap))
        # 配置点名的每一条都要有下文，包括目录里没有的、主机没写怎么连的、gen.py 说走不了的。
        asked = {(j["id"], j["host"]): j for j in js if not j["indirect"]}
        by_hand = lambda aid: cat["adapters"].get(aid, {}).get("status") in ("local", "manual")
        for aid, h, (ok, _) in plan if limited else []:
            if (aid, h) not in asked:
                j = asked[aid, h] = dict(judge(cat, cfg, env, aid, h, det_main, hosts_det, probes, verified, cap), indirect=False)
                if j["usable"]:
                    use.append(j)
            j = asked[aid, h]
            if cap in gen.GEN_CAPS and j["usable"] and not ok and not by_hand(aid):
                j["step"] = "no_adapter"
        if cap in gen.GEN_CAPS:
            by_route = {(j['id'], j['host']): j for j in use if not j['indirect']}
            # gen.py 不经手的本机工具（ACE-Step 这类）配置里点了名也算数：装好了，导演自己去跑。
            selected = [by_route[aid, h] for aid, h, (ok, _) in plan if (ok or limited and by_hand(aid)) and (aid, h) in by_route]
            if limited and not selected:
                row['limited'] = [aid for aid, _ in ents if aid in cat['adapters']]
                defaults = gen.candidates(cat, {**cfg, 'routes': {}}, env, cap, check)[0]
                row['alternative'] = next((aid for aid, h, (ok, _) in defaults
                                           if ok and (aid, h) in by_route and (aid, h) not in ents), None)
            # Preserve the informational indirect/manual channels only when unrestricted.
            use = selected + ([] if limited else [j for j in use if j['indirect'] or j['status'] not in RUNNABLE])
        # 走不通的：配置点名的全算；没点名的，只说手里已经有密钥、差一步就能用的。
        works = {(j["id"], j["host"]) for j in use}
        row["gaps"] = gaps_of(cat, [asked[k] for k in dict.fromkeys(ents) if k in asked and k not in works and asked[k].get("step")
                                    and (limited or asked[k]["step"] in ("gateway", "gateway_env", "key_new", "key_part", "key_bad"))])
        direct = [j for j in use if not j["indirect"]]
        got = set()
        for j in use:
            ad = cat["adapters"][j["id"]]
            got |= set(ad["indirect"][cap]["subcaps"] if j["indirect"] else (ad.get("subcaps") or {}).get(cap, []))
        miss_key = [(s, v) for s, v in (c.get("subcaps") or {}).items() if v.get("key") and s not in got]
        if not use:
            state = "缺"
        elif miss_key or not direct:
            state = "部分"
        else:
            state = "有"
        row.update(kind="gen", providers=js, usable=use, state=state, missing_key=miss_key if use else [],
                   in_routes=bool(((cfg or {}).get("routes") or {}).get(cap)))
        if use and not direct:
            row["note"] = "只有间接来源：" + "；".join(f"{j['label']}（{j['how']}）" for j in use)
        rows.append(row)
    return rows


# ------------------------------------------------------------------ 输出
def w(s: str) -> int:
    return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in s)


def pad(s: str, n: int) -> str:
    return s + " " * max(0, n - w(s))


def short_status(j, cat) -> str:
    v = j.get("verified")
    if v:
        return f"tested {v['date'][5:]}"
    return j["status"]


def fillers(cat, cap, sub, n=3, det=None) -> list[str]:
    """能补上某个子能力的供应商（非私有），能直接用的适配器在前。"""
    ids = [a for a, ad in cat["adapters"].items() if sub in (ad.get("subcaps") or {}).get(cap, [])
           and not cat["providers"][ad["provider"]].get("private")]
    if det is not None and det.get("codex_login") != "yes":
        ids = [a for a in ids if cat["adapters"][a].get("needs") != "codex_login"]
    ids.sort(key=lambda a: STATUS_RANK.get(cat["adapters"][a]["status"], 9))
    out = []
    for a in ids[:n]:
        ad = cat["adapters"][a]
        env = (ad.get("env") or []) + (ad.get("env_all") or [])
        need = "配 " + " + ".join(env) if env else (ad.get("install") or "本地工具")
        out.append(f"{a}（{ad['status']}，{need}）")
    return out


def alt_name(row, cat) -> str:
    """能改用的那家。走不通的正是别的机器上的同一家时，要说明白是这台电脑上的。"""
    n = short_name(cat, row["alternative"])
    return f"这台电脑上的 {n}" if any(g["host"] and g["name"] == n for g in row.get("gaps") or []) else n


def route_text(row, cat) -> str:
    if row["kind"] == "local":
        return row.get("note", "")
    if not row["usable"]:
        alt = [fill_words("可以改用 " + alt_name(row, cat))] if row.get('alternative') else []
        return "；".join([g["say"] for g in row.get("gaps") or []] + alt) or "—"
    parts = []
    for j in row["usable"]:
        t = f"{j['label']}[{short_status(j, cat)}]"
        if j["indirect"]:
            t += "(间接)"
        parts.append(t)
    return parts[0] + (" → " + " / ".join(parts[1:]) if parts[1:] else "")


def by_hand_text(row, cat) -> str:
    """排在第一的那条要导演自己去跑的话，说清在哪台、怎么跑。"""
    j = next(iter(row.get("usable") or []), None)
    ad = cat["adapters"][j["id"]] if j else {}
    text = ad.get("by_hand") or (ad.get("by_hand_remote") if j and j["host"] else None)
    return f"{fill_words(text, h=j['host'] or '这台电脑')}（{j['why']}）" if text else ""


def tell_owner(cat, cap: str) -> str:
    """缺一项时，导演先对用户说什么。换做法由用户定，不能悄悄换。"""
    c = cat["capabilities"][cap]
    o = c.get("owner")
    if not o:
        return f"这台电脑还缺 {c['name']}，装好再开工。他说不装，再一起定换哪种做法"
    return f"现在还差「{o['name']}」，{o['without']}；补上以后，{o['gain']}。等他定了补还是换做法再往下做，不要自己悄悄换"


def only_from_extras(cat, films, need, caps) -> dict:
    """必配缺口里，哪些只是 --film 里 promo 以外的片型带进来的：{能力: [带它进来的片型]}。
    promo 本身要的、--need 点名要的不算。片型里没有 promo 或只有一种片型时不分，返回空。"""
    films = list(films or [])
    if "promo" not in films or len(films) < 2:
        return {}
    base, _ = expand_film(cat, ["promo"], list(need or []))
    out = {}
    for cap in caps:
        if base.get(cap) == "必配":
            continue
        by = [f for f in films if f != "promo" and cap in _film_required(cat, f)]
        if by:
            out[cap] = by
    return out


def _film_required(cat, film) -> list[str]:
    req = list(cat["films"][film].get("required", []))
    return [c for r in req for c in (cat["local_base"] if r == "@local_base" else [r])]


def print_report(rows, cat, meta, manual, verbose, det=None, films=None, need=None):
    order = {"必配": 0, "建议": 1, "可选": 2}
    rows = sorted(rows, key=lambda r: (order[r["level"]], list(cat["capabilities"]).index(r["cap"])))
    print(meta)
    head = ["能力", "级别", "状态", "当前路由 → 备用 / 说明"]
    cells = [[f"{r['cap']} {r['name'] if r['kind'] == 'gen' else ''}".strip(), r["level"], r["state"], route_text(r, cat)] for r in rows]
    width = [max(w(x[i]) for x in cells + [head]) for i in range(3)]
    print("  ".join(pad(h, width[i]) if i < 3 else h for i, h in enumerate(head)))
    for x in cells:
        print("  ".join(pad(c, width[i]) if i < 3 else c for i, c in enumerate(x)))
        if verbose:
            r = rows[cells.index(x)]
            for j in r.get("providers", []):
                keys = "，".join(f"{n} {'有' if h else '没有'}" for n, h in j["keys"]) or "不需要 key"
                pr = f"；探测：{j['probe'][1]}" if j.get("probe") else ""
                v = f"；最近实测 {j['verified']['date']} {j['verified'].get('model') or ''}" if j.get("verified") else ""
                mark = "✓" if j["usable"] else "·"
                print(f"      {mark} {pad(j['label'], 22)} {pad(j['status'], 11)} {keys}{pr}{v}"
                      + (f"；{j['why']}" if j["why"] and not (j.get("probe") and j["why"] == j["probe"][1]) else "")
                      + ("（间接）" if j.get("indirect") else ""))
    if manual:
        print("另外需要人提供：" + "；".join(manual))
    part = [r for r in rows if r["state"] == "部分" and r["level"] != "可选"]
    part_opt = [r for r in rows if r["state"] == "部分" and r["level"] == "可选"]
    if part or part_opt:
        print("\n部分（能力有，缺关键子能力）：")
        for r in part + part_opt:
            if r.get("note") and r["kind"] == "gen":
                print(f"  {r['cap']}［{r['level']}］{r['note']}")
            for s, v in r["missing_key"]:
                print(f"  {r['cap']}［{r['level']}］缺「{v['name']}」：{v.get('impact', '')}。绕法：{v.get('workaround', '—')}")
                fill = fillers(cat, r["cap"], s, det=det)
                if fill:
                    print(f"     要补：{'；'.join(fill)}")
    hands = [(r["cap"], t) for r in rows if r["kind"] == "gen" and (t := by_hand_text(r, cat))]
    if hands:
        print("\n要自己去跑的：")
        for cap, t in hands:
            print(f"  {cap}：{t}")
    detour = [r for r in rows if r["kind"] == "gen" and r["usable"] and r.get("in_routes") and r.get("gaps")]
    if detour:
        print("\n配了却走不通的路线（能力还有，走的是另一条）：")
        for r in detour:
            for g in r["gaps"]:
                print(f"  {r['cap']} {'、'.join(g['routes'])}：{g['say']}。{g['fix']}。现在走 {r['usable'][0]['label']}")
    # 可选的能力平时不列；用户自己配了路线却走不通的要说。
    gaps = [r for r in rows if r["state"] == "缺" and (r["level"] in ("必配", "建议") or r.get("in_routes"))]
    if gaps:
        print("\n缺口：")
        for r in gaps:
            print(f"  ［{r['level']}］{r['cap']} {cat['capabilities'][r['cap']]['name']}："
                  + (r.get('note', '') if r['kind'] == 'local' else '配置里写的路线走不通' if r.get('in_routes') else '还没有配好的'))
            if r["kind"] == "local":
                print(f"     装法：{r.get('fix') or '—'}")
                print(f"     先告诉用户：{tell_owner(cat, r['cap'])}。")
                continue
            for g in r.get("gaps") or []:
                print(f"     差这一步：{g['say']}。{g['fix']}。（{'、'.join(g['routes'])}）")
                if g.get("install"):
                    print(f"       装法：{g['install']}")
            if r.get("alternative"):
                print(f"     现在就能改用：{alt_name(r, cat)}（{r['alternative']}，写进配置 routes.{r['cap']}，或在板子的「模型」里点「改用」）")
            print(f"     先告诉用户：{tell_owner(cat, r['cap'])}。")
            if cat["capabilities"][r["cap"]].get("workaround"):
                print(f"     不配的话：{cat['capabilities'][r['cap']]['workaround']}")
            told = {parse_route(x)[0] for g in r.get("gaps") or [] for x in g["routes"]}
            alts = [a for a in r.get("alts") or [] if a["id"] not in told]
            if alts and told:
                print("     上面补不了，再看别家：")
            for a in alts:
                todo = ("配 " + " 或 ".join(a["env"])) if a["env"] else (a.get("install") or "装好本地工具")
                where = f"；去 {a['key_url']} 拿" if a.get("key_url") else ""
                print(f"     - {a['id']}（{a['name']}，适配器 {a['status']}）：{todo}{where}")
    hard = [r for r in gaps if r["level"] == "必配"]
    print()
    if hard:
        caps = [r["cap"] for r in hard]
        extra = only_from_extras(cat, films, need, caps)
        if extra and len(extra) == len(caps):
            by = "、".join(dict.fromkeys(f for fs in extra.values() for f in fs))
            print(f"必配缺口 {len(hard)} 项：{'、'.join(caps)}。这几项只是 --film 里的 {by} 带进来的：做一条普通的片（promo）不需要它们。"
                  f"这部片用不到（不配人声、不拆参考片的台词）就去掉 --film 里的 {by} 重跑、照常开工，不用让人去配；真用得到再请人配。")
        else:
            tail = ""
            if extra:
                tail = "（其中 " + "、".join(extra) + " 只是 --film 里的 " + "、".join(dict.fromkeys(f for fs in extra.values() for f in fs)) \
                    + " 带进来的，这部片用不到就去掉那一项，不用配）"
            print(f"必配缺口 {len(hard)} 项：{'、'.join(caps)}。先配好这些再开工{tail}。")
    else:
        soft = [r for r in gaps if r["level"] == "建议"]
        print("必配能力齐，可以开工。" + (f"建议级缺口 {len(soft)} 项见上，由人决定配不配。" if soft else ""))
    return 2 if hard else 0


# ------------------------------------------------------------------ 板子上填网关地址
def plan_gateway(cat, text: str, env: dict, held: dict) -> dict:
    """他要把地址换成 text（空的就是删掉）：能不能用、密钥会发到哪个域名、要存成什么。只查不存，存由板子在他确认后做。"""
    origin = ""
    if text.strip():
        origin, why = parse_gateway(text)
        if not origin:
            return {"error": why}
        try:
            _check_media_url(origin)                 # 和下载用同一条规则：本机和内网地址不收
        except GenError as e:
            return {"error": "gateway_private" if "内网" in str(e) else "gateway_lost"}
        except OSError:
            return {"error": "gateway_lost"}
    names = {n for a in cat["adapters"].values() if a["provider"] == "mopass" for n in a.get("env") or []}
    every = {n: [v for v in [env.get(n, ""), *held.get(n, [])] if v.strip()] for n in names}
    old = panel_gateway()
    owner, before = dict(old.get("keys") or {}), set(old.get("seen") or [])
    # 一直在给旧地址用的归旧地址；头一次填，才归这一个。已经换过地址的，没记过的就是说不清，不替他猜。
    whose = "" if moved(old) else old.get("value") or (origin if before <= {origin} else "")
    if whose:
        for v in (v for vs in every.values() for v in vs):
            owner.setdefault(key_tag(v), whose)
    record = {"value": origin, "keys": owner, "seen": sorted((before | {old.get("value"), origin}) - {"", None})}
    unknown = None if moved(record) else origin
    fit = [any(owner.get(key_tag(v), unknown) == origin for v in vs) for vs in every.values() if vs]
    return {"host": origin.removeprefix("https://"), "sends": any(fit), "holds": not all(fit) if fit else moved(record),
            "record": record}


# ------------------------------------------------------------------ --init
def build_config(cat, old: dict | None, env_files, hosts, taste, rows, det_main) -> dict:
    """在现有配置上补，不删：他配过的路线原样留着，走不通的在 not_working 里注明为什么；别的键也不动。"""
    before = (old or {}).get("not_working") or {}
    old = {k: v for k, v in (old or {}).items() if k != "not_working"}
    asked = old.get("routes") or {}
    cfg = {**old, "env_files": env_files, "hosts": hosts, "routes": dict(asked), "taste": taste}
    broken = {}
    for r in rows:
        if r["kind"] != "gen":
            continue
        if asked.get(r["cap"]):
            why = {parse_route(x): g["say"] for g in r.get("gaps") or [] for x in g["routes"]}
            if bad := {x: why[parse_route(x)] for x in asked[r["cap"]] if parse_route(x) in why}:
                broken[r["cap"]] = bad
            continue
        rt = []
        for j in r["usable"]:
            if j["indirect"] or j["status"] not in RUNNABLE:
                continue
            if j.get("id") == "codex-cli" and det_main.get("codex_login") != "yes":
                continue
            rt.append(j["label"])
        if r["cap"] == "img.gen":
            # 优先 API；本机登录的 codex-cli 作为候选。
            rt.sort(key=lambda x: x.startswith("codex-cli"))
        if rt:
            cfg["routes"][r["cap"]] = rt
    paths = dict(old.get("paths") or {})
    if det_main.get("acestep"):
        paths.setdefault("acestep", det_main["acestep"].replace(str(Path.home()), "~", 1))
    if paths:
        cfg["paths"] = paths
    if broken:
        same = {k: v for k, v in before.items() if k != "since"} == broken
        cfg["not_working"] = {"since": same and before.get("since") or time.strftime("%Y-%m-%d"), **broken}
    return cfg


def replace_config(path: Path, text: str) -> Path | None:
    """先把原来那份原样备份在旁边，再整份换上；中途断了，原来那份还在。返回备份的路径。"""
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    backup = None
    if path.exists():
        for i in range(100):
            backup = path.with_name(f"{path.name}.{time.strftime('%Y%m%d-%H%M%S')}{f'-{i}' if i else ''}.bak")
            try:
                fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                break
            except FileExistsError:
                continue
        else:
            raise SystemExit("备份没写成，配置没动。")
        with os.fdopen(fd, "wb") as f:
            f.write(path.read_bytes())
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return backup


def tilde(p: str) -> str:
    home = str(Path.home())
    return "~" + p[len(home):] if p == home or p.startswith(home + "/") else p


def dump_config(cfg: dict) -> str:
    """缩进 JSON，但字符串列表压成一行，方便人读和改。"""
    text = json.dumps(cfg, ensure_ascii=False, indent=1)
    text = re.sub(r"\[\s*((?:\"[^\"\n]*\",?\s*)+)\]",
                  lambda m: "[" + ", ".join(s.strip().rstrip(",") for s in m.group(1).split("\n") if s.strip()) + "]", text)
    return text + "\n"


def probe_one(cat, pid, env):
    p = cat['providers'][pid]
    if pid == 'mopass' and not mopass_origin():
        return 'no_endpoint', mopass_setup()
    if not any((ad.get('env') or ad.get('env_all')) and env_status(ad, env)[0]
               for ad in p['adapters'].values()):
        return 'no_key', '没有密钥'
    if not p.get('probe') or p['probe'].get('local_only'):
        return 'skip', '没有免费查询'
    return free_get(cat, pid, env)


def main() -> int:
    ap = argparse.ArgumentParser(description="CodeToVideo 能力自检：按能力报缺口；--init 生成本机路由配置。",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__ + KEY_HELP)
    ap.add_argument("--film", default="promo", help="片型，可组合：promo,code,3d,voice,ui（默认 promo）")
    ap.add_argument("--need", default="", help="额外必配的能力，逗号分隔（如 aud.tts,asr）")
    ap.add_argument("--probe", action="store_true", help="对有 key 的供应商打白名单里的免费 GET")
    ap.add_argument('--probe-provider', help='只测指定供应商（与 --probe --json - 同用）')
    ap.add_argument("--host", help="本地项改在配置 hosts.<名> 上检测")
    ap.add_argument("--verbose", "-v", action="store_true", help="列出每项能力下所有供应商的明细")
    ap.add_argument("--json", help="结果另存为 JSON（不含 key 值）")
    ap.add_argument("--config", help="配置路径（默认 ~/.config/codetovideo/config.json）")
    ap.add_argument("--init", action="store_true", help="按检测结果生成本机配置")
    ap.add_argument("--force", action="store_true", help="--init 时写进已有配置（先备份，配过的路线不删）")
    add_env_file_argument(ap)
    ap.add_argument("--hosts-json", help="--init 用：主机定义 JSON（字符串或文件），格式见 templates/ctv.config.example.json")
    ap.add_argument("--gateway", help=argparse.SUPPRESS)   # 板子专用：查一个要填的网关地址，不存
    ap.add_argument("--taste", help="--init 用：口味档名（taste/<名>.md）")
    a = ap.parse_args()

    cat = load_catalog()
    # The board shows machine defaults, not an unrelated ctv.json in the host cwd.
    # --init 写的是本机配置，也不能把眼前这个项目的 ctv.json 混进去。
    cfg, cfg_path, cfg_src = load_config(a.config, None if a.json == '-' or a.init else Path.cwd())
    films = [f for f in a.film.split(",") if f]
    need = [n for n in a.need.split(",") if n]
    try:
        apply_custom_adapters(cat, cfg)
        level, manual = expand_film(cat, films, need)
    except (GenError, SystemExit) as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1

    if a.init:
        hosts = dict((cfg or {}).get("hosts") or {})
        if a.hosts_json:
            src = Path(a.hosts_json).expanduser()
            hosts.update(json.loads(src.read_text() if src.is_file() else a.hosts_json))
        env_files = config_env_files(cfg, a.env_file)
        cfg = dict(cfg or {}, hosts=hosts, env_files=env_files)
    if a.host and a.host not in ((cfg or {}).get("hosts") or {}):
        print(f"错误：配置里没有主机 {a.host}（{cfg_path}）。", file=sys.stderr)
        return 1

    sources = {}
    held = {}
    env, files = load_env(cfg, [] if a.init else a.env_file, sources=sources if a.json == '-' else None, held=held)
    if a.gateway is not None:
        print(json.dumps(plan_gateway(cat, a.gateway, env, held)))
        return 0
    if a.probe_provider:
        if not a.probe or a.json != '-' or a.probe_provider not in cat['providers']:
            ap.error('请用 --probe --json - 指定能力表里的供应商')
        result = {'probe': probe_one(cat, a.probe_provider, env)[0]}
        print(json.dumps(result))
        return 0
    det_main = detect(cfg, a.host)
    if det_main.get("_error"):
        print(f"错误：在 {a.host} 上检测失败：{det_main['_error']}", file=sys.stderr)
        return 1
    # 路由里写了 @主机 的（--init 时是所有主机），去那台查本地项（只读命令）
    route_hosts = set(((cfg or {}).get("hosts") or {}) if a.init else [])
    for lst in ((cfg or {}).get("routes") or {}).values():
        for r in lst:
            if h := parse_route(r)[1]:
                route_hosts.add(h)
    hosts_det = detect_hosts(cfg, route_hosts, {a.host: det_main} if a.host in route_hosts else {})
    probes = {}
    if a.probe:
        for pid in cat['providers']:
            result = probe_one(cat, pid, env)
            if result[0] not in ('skip', 'no_key', 'no_endpoint'):
                probes[pid] = result
    verified = read_verified(verified_path(cfg_path))
    rows = evaluate(cat, cfg, env, level, det_main, hosts_det, probes, verified)
    for r in rows:
        if r["kind"] == "gen" and r["state"] == "缺":
            r["alts"] = [a for a in alternatives(cat, r["cap"], env)
                         if not (a["id"] == "codex-cli" and det_main.get("codex_login") != "yes")]

    if a.init:
        new = build_config(cat, cfg, (cfg or {}).get("env_files") or [], (cfg or {}).get("hosts") or {},
                           a.taste or (cfg or {}).get("taste"), rows, det_main)
        text = dump_config(new)
        print("检测：本机" + "".join(f" + {h}（{'通' if not d.get('_error') else d['_error']}）" for h, d in hosts_det.items()))
        print("env 文件：" + ("，".join(f"{f}（{'在' if ok else '不存在'}）" for f, ok in files) or "无（只用进程环境变量）"))
        if cfg_path.exists() and not a.force:
            old = cfg_path.read_text()
            diff = list(difflib.unified_diff(old.splitlines(), text.splitlines(), str(cfg_path), "按检测结果建议", lineterm=""))
            if diff:
                print(f"{cfg_path} 已存在，没改。建议改动（加 --force 写进去，会先备份；配过的路线都保留）：")
                print("\n".join(diff))
            else:
                print(f"{cfg_path} 已存在，和检测结果一致。")
            return 0
        backup = replace_config(cfg_path, text)
        if backup:
            print(f"原来的配置备份在 {backup}")
        for cap, bad in (new.get("not_working") or {}).items():
            if cap != "since":
                print("".join(f"保留但现在走不通：{cap} {x}（{why}）\n" for x, why in bad.items()), end="")
        print(f"已写 {cfg_path}：")
        print(text, end="")
        return 0

    where = det_main["_where"] + (f"（{det_main.get('host')}）" if a.host else f"（{socket.gethostname().split('.')[0]}）")
    meta = [f"CodeToVideo 能力自检 · 片型 {'+'.join(films)}{(' +' + ','.join(need)) if need else ''} · 本地项在{where}"]
    meta.append("配置：" + (" + ".join(cfg_src) if cfg_src else "未设本机配置，使用默认路由；可用 doctor.py --init 生成配置"))
    if files:
        meta.append("env 文件：" + "，".join(f"{f}（{'在' if ok else '不存在'}）" for f, ok in files))
    if hosts_det:
        meta.append("路由主机：" + "，".join(f"{h}（{'通' if not d.get('_error') else d['_error']}）" for h, d in hosts_det.items()))
    meta.append("探测：" + ("，".join(f"{p} {r[1]}" for p, r in probes.items()) or "有 key 的都没有免费 GET")
                if a.probe else "探测：没打（加 --probe 只打白名单免费 GET）")
    if a.json == '-':
        with contextlib.redirect_stdout(io.StringIO()):
            rc = print_report(rows, cat, "\n".join(meta), manual, a.verbose, det=det_main, films=films, need=need)
        tags = {aid: access_tag(aid, key) for aid, ad in cat['adapters'].items()
                if ad['provider'] == 'mopass' and (key := key_for(ad, env)[1])}
        print(json.dumps(dict(exit=rc, sources=sources, chrome=bool(det_main.get('chrome')), tags=tags,
                              mopassConfigured=bool(mopass_origin()),
                              gateway=dict(origin=mopass_origin(), source=gateway()[1], held=sorted(n for n in held if withheld([n]))),
                              caps=[dict(cap=r['cap'], state=r['state'], level=r['level'],
                                         limited=r.get('limited'), alternative=r.get('alternative'),
                                         gaps=[{k: g[k] for k in ('step', 'provider', 'name', 'host', 'need', 'say', 'fix')} for g in r.get('gaps') or []],
                                          adapter=(aid := next((a['id'] for a in r.get('usable', [])), None)),
                                          model=configured_model(cfg, aid, cat['adapters'].get(aid)) if aid else None,
                                         via=next((a['provider'] for a in r.get('usable', [])), None))
                                    for r in rows])))
        return 0
    rc = print_report(rows, cat, "\n".join(meta), manual, a.verbose, det=det_main, films=films, need=need)
    if a.json:
        out = dict(films=films, need=need, where=det_main["_where"], config=cfg_src, exit=rc, manual=manual,
                   probes={k: list(v) for k, v in probes.items()},
                   local={k: v for k, v in det_main.items() if not k.startswith("_")},
                   caps=[{k: v for k, v in r.items()} for r in rows])
        Path(a.json).write_text(json.dumps(out, ensure_ascii=False, indent=1, default=str))
        print(f"（JSON 已写 {a.json}）")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
