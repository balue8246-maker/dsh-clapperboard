"""codex-cli：codex 内置出图（gpt-image-2），走 ChatGPT 登录。

两种跑法：
- 本机：codex 在本机登录了，直接在临时目录里 codex exec。
- 远端：路由写 codex-cli@<主机>，主机取自配置 hosts.<主机>：
    run      远端执行命令的前缀（如 "ssh mybox"）
    rsync_e  可选，rsync -e 的值；rsync_host 可选，rsync 目标主机名（默认就是主机名）
    env      可选，远端命令前 export 的变量（如代理）
    scratch  可选，远端临时目录根（默认 ~/scratch/ctv-gen）
  流程：建远端临时目录 → rsync 参考图过去 → codex exec … -i 参考图 → rsync 拉回 → 删远端临时目录。
"""
from __future__ import annotations

import shlex
import shutil
import subprocess

from _env import child_env
from .common import GenError, local_path

REMOTE_PATH = "export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/bin:$PATH"


def _ask(name, job, refs, size) -> str:
    return (f"用内置 image generation 工具生成一张 {size} 的图（不要写代码画图）。"
            + ("参考附上的图。" if refs else "") + f"画面：{job['prompt'].strip()} 保存为 ./{name}.png，只生成这一张。")


def remote_prefix(host: dict, preview=False) -> str:
    exports = ''.join(f"export {k}={shlex.quote('***' if preview else str(v))}; "
                      for k, v in child_env(host.get('env') or {}).items())
    return f"{REMOTE_PATH}; {exports}"


def host_cmd(host: dict, remote: str) -> list[str]:
    return ["bash", "-c", f"{host['run']} {shlex.quote(remote)}"]


def _steps(job, ctx, preview=False):
    name, proj, out = ctx.name, ctx.proj, ctx.out
    refs = [local_path(proj, r) for r in job.get("refs") or []]
    size = job.get("size", "1536x1024")
    ask = _ask(name, job, refs, size)
    iflags = " ".join(f"-i refs/{shlex.quote(r.name)}" for r in refs)
    if not ctx.host_name:                                   # 本机
        wdir = proj / "gen" / ".codex-tmp" / out.stem
        cmd = ["codex", "exec", "--skip-git-repo-check", "-s", "workspace-write"]
        for r in refs:
            cmd += ["-i", f"refs/{r.name}"]
        cmd += ["-o", "last.txt", "--", ask]
        return "local", wdir, refs, cmd
    h = ctx.host
    rdir = f"{h.get('scratch', '~/scratch/ctv-gen')}/{proj.name}-{out.stem}"
    rhost = h.get("rsync_host", ctx.host_name)
    e = f"-e \"{h['rsync_e']}\" " if h.get("rsync_e") else ""
    remote = (f"{remote_prefix(h, preview)}cd {rdir} && "
              f"codex exec --skip-git-repo-check -s workspace-write {iflags + ' ' if iflags else ''}-o last.txt -- {shlex.quote(ask)}")
    steps = [host_cmd(h, f"mkdir -p {rdir}/refs")]
    if refs:
        steps.append(["bash", "-c", f"rsync -a {e}{' '.join(shlex.quote(str(r)) for r in refs)} {rhost}:{rdir}/refs/"])
    steps.append(host_cmd(h, remote))
    steps.append(["bash", "-c", f"rsync -a {e}{rhost}:{rdir}/{shlex.quote(name)}.png {shlex.quote(str(out))}"])
    steps.append(host_cmd(h, f"rm -rf -- {rdir}"))
    return "remote", rdir, refs, steps


def plan(job, ctx) -> list[str]:
    mode, d, refs, x = _steps(job, ctx, preview=True)
    if mode == "local":
        return [f"在本机执行（临时目录 {d}，拷出后删除）：", "   " + " ".join(shlex.quote(c) for c in x)]
    lines = [f"在 {ctx.host_name} 执行（远端临时目录 {d}，拉回后删除）："]
    for i, s in enumerate(x, 1):
        lines.append(f"   {i}. " + s[2])
    return lines


def run(job, ctx) -> dict:
    mode, d, refs, x = _steps(job, ctx)
    if mode == "local":
        if not shutil.which("codex"):
            raise GenError("本机没有 codex 命令；路由写 codex-cli@<已登录的主机>，或先 codex login。")
        (d / "refs").mkdir(parents=True, exist_ok=True)
        for r in refs:
            shutil.copy2(r, d / "refs" / r.name)
        try:
            p = subprocess.run(x, cwd=d, env=child_env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=ctx.timeout)
            if p.returncode:
                raise GenError(f"Codex 出图失败（退出码 {p.returncode}）。请检查登录状态和网络。", sent=True)
            png = d / f"{ctx.name}.png"
            if not png.exists():
                raise GenError(f"codex 跑完但没有 {png.name}；看 {d}/last.txt", sent=True)
            shutil.move(str(png), ctx.out)
        finally:
            if ctx.out.exists():
                shutil.rmtree(d, ignore_errors=True)
        return {}
    for s in x[:-1]:
        p = subprocess.run(s, env=child_env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=ctx.timeout)
        if p.returncode:
            raise GenError(f"远端出图或传输失败（退出码 {p.returncode}）。请检查远端登录状态和网络。", sent=True)
    if not ctx.out.exists():
        raise GenError(f"codex 跑完但没拉回 {ctx.out.name}；看 {ctx.host_name}:{d}/last.txt", sent=True)
    subprocess.run(x[-1], env=child_env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    return {}


ADAPTERS = {"codex-cli": (plan, run)}
