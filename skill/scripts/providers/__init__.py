"""适配器注册表：适配器 id → (plan, run)；可续等的适配器另有 id → (plan_resume, resume)。

plan(job, ctx) -> list[str]   dry-run 打印用（key 打码、base64 截断），不发请求、不写文件。
run(job, ctx)  -> dict        真调用；产物写到 ctx.out（或返回 {"output": 另一个路径}），可返回 task_id / model。
resume(job, ctx) -> dict      只按 ctx.resume 里的任务号查询并取回，绝不创建新任务。
                              不在 RESUME 里的适配器不支持续等：gen.py 在发任何请求前拒绝，不会调 run。
新增供应商：在本目录写一个模块导出 ADAPTERS，在下面登记，并在 capabilities.json 把状态从 catalog 改成 implemented；
第一次真跑成功后 gen.py 会写 ~/.config/codetovideo/verified.jsonl，doctor 就按 tested 排序。
"""
from . import ark, codex_cli, dashscope, elevenlabs, mopass, openai, openrouter

REGISTRY = {}
RESUME = {}
for _m in (mopass, dashscope, codex_cli, openai, ark, openrouter, elevenlabs):
    REGISTRY.update(_m.ADAPTERS)
    RESUME.update(getattr(_m, "RESUME", {}))
