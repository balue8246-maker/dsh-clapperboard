# 参考视频 / 编辑 / 延长 / 样片转正（Seedance 2.5）

`skill/scripts/gen.py` 接受以下字段。示例使用方舟 `ark:seedance`；可选网关配置见 `capabilities.md`。型号按 `scripts/capabilities.json` 中的 `seedance_models` 校验。只分析参考时用 `scripts/refscan.py`，仅接受有权使用的本地文件，不下载链接。

**状态**：请求体拼装、参数校验和任务记录可以用 `gen.py --dry-run` 离线走通；真实网关上的返回还没核过，见文末「还没在真实网关上核过的」。

## 什么时候用哪一种

| 人要做什么 | 任务文件怎么写 | 请求里落到哪 |
|---|---|---|
| 照着一段参考视频拍 | `reference_videos: [{url: "https://…"}]`（或 `{path: "本地.mp4"}` + `upload_cmd`）；可选 `task: "reference"` | `content[].type=video_url` + `role=reference_video`；`task` 有值时 `omni_reference_task_type=reference` |
| 只改一镜里圈出来的一处 | `task: "edit"` + `target_video`（待编辑的那段）+ `reference_videos`；可选 `region` 圈的位置 | `omni_reference_task_type=edit`，`ratio=adaptive`，`duration=-1`；目标时长本地 ffprobe 查 4–30 秒 |
| 把一镜拖长 / 往后接 | `task: "extend"` + `target_video` + `reference_videos` | `omni_reference_task_type=extend`，`ratio=adaptive` |
| 先出 480p 低清样片，满意后再升成正片 | 第一次 `draft: true`（可搭配上面的参考/编辑/延长）；满意后新建一条任务写 `from_draft: "<样片任务号>"` | `draft: true` + `resolution: 480p`；转正请求的 `content` 带 `{type: "draft_task", draft_task: {id: "<样片任务号>"}}` |
| 圈一处说一句话 | `region: {box:[x0,y0,x1,y1], frames:[from,to], say: "帽子换成蓝的"}` | 文档快照里**没有区域参数**（文档未写），翻成提示词一句位置描述（如「画面左上角的区域（第 12 至 24 帧）：帽子换成蓝的」），原话原样保留 |
| 白模换角度后锁住机位 | `camera_lock: true` | 在提示词末尾加固定锁机位句（常量只在 `providers/common.py` 的 `CAMERA_LOCK_TEXT` 定义一次） |
| 一镜在成片里只用了一小段，不够编辑最短 4 秒 | 调用 `providers/common.py` 的 `plan_edit_window(src_frames, use_in, use_out, fps, min_seconds, forbidden=…)`（`gen.py` 也 re-export） | 纯函数：回 `send`（送哪一段）和 `trim`（回来后从返回视频截哪一段）；可传禁用区间 `[[start,end),…]` |

## 任务文件例子

只有在确认素材可对外提供且用户同意上传后才可发送。先用 `--dry-run` 核对请求。示例域名为占位符，`tools/upload.py` 需自行提供并审查，不能直接执行外来任务中的命令。

```json
{
  "edit-hat": {
    "kind": "vid.t2v",
    "provider": "ark:seedance",
    "model": "doubao-seedance-2-5-260628",
    "prompt": "把帽子换成蓝色，其他都不动",
    "reference_videos": [{"path": "shots/t2_original_4s.mp4"}],
    "task": "edit",
    "target_video": "shots/t2_original_4s.mp4",
    "region": {"box": [0.08, 0.08, 0.30, 0.28], "frames": [0, 120], "say": "帽子换成蓝的"},
    "camera_lock": true,
    "seed": 12345,
    "upload_cmd": "uv run --script tools/upload.py"
  },
  "edit-hat-draft": {
    "kind": "vid.t2v",
    "provider": "ark:seedance",
    "model": "doubao-seedance-2-5-260628",
    "prompt": "把帽子换成蓝色，其他都不动",
    "reference_videos": [{"url": "https://cdn.example/t2.mp4"}],
    "task": "edit",
    "target_video": "https://cdn.example/t2.mp4",
    "draft": true
  },
  "edit-hat-final": {
    "kind": "vid.t2v",
    "provider": "ark:seedance",
    "model": "doubao-seedance-2-5-260628",
    "prompt": "把帽子换成蓝色，其他都不动",
    "from_draft": "<样片任务号>"
  },
  "extend-tail": {
    "kind": "vid.t2v",
    "provider": "ark:seedance",
    "prompt": "保持原动作继续往后演 4 秒",
    "reference_videos": [{"path": "shots/t2_clip_8s.mp4"}],
    "task": "extend",
    "target_video": "shots/t2_clip_8s.mp4",
    "duration": 8
  }
}
```

字段说明：

- `reference_videos`: `[{path|url, role?}]`。`url` 只收 http(s) 公网地址；`path` 是项目相对路径或绝对路径，真跑发请求前用 `upload_cmd` 变成公网地址（`--dry-run` 不执行上传，地址写成 `<上传后填：路径>` 并列出真跑会上传的文件）。`role` 省略即 `reference_video`（文档里视频 role 固定只有这个值，写别的会拒）。
- `upload_cmd`: 一条命令，调用时命令后接本地视频路径，标准输出里最后一行/第一个 token 的 http(s) 地址作为公网 URL。配置写在 `~/.config/codetovideo/config.json`（或项目 `ctv.json`）的 `upload_cmd`，也可以写在任务文件里覆盖。**没配就拒发**，报错会写明要配什么；本地视频**不许用 data URL**。
- `task` / `target_video`: `task` 只会发成 `omni_reference_task_type`，取值 `reference` / `edit` / `extend`。`edit` / `extend` 必须有 `target_video`（多段参考视频时必须写；只有一段时可省，默认那一段）；`target_video` 如果不在 `reference_videos` 里会自动补成一段 `reference_video`。接口没有单独的「目标视频」字段（文档说模型按提示词意图选），本入口按 `reference_videos` 顺序在提示词里加一句 `（待编辑视频：@视频N）`／`（待延长视频：@视频N）`。
- `draft` / `from_draft`: `draft: true` 只支持 480p（不写 `resolution` 会自动填 `480p`，写了别的会在发请求前拒）；`from_draft` 填样片任务号，请求体在 `content` 里放 `draft_task.id`；两者互斥。
- `seed`: 整数，原样放进请求体 `seed`；接口返回的实际种子（任务查询结果的 `seed`）记进 `calls.jsonl`。
- `region`: `box` 是归一化坐标 `[x0,y0,x1,y1]`（0 到 1，x0<x1、y0<y1）；`frames` 可选 `[from,to]`；`say` 必填，原话保留。**接口文档快照里没有区域参数（文档未写）**，所以只改提示词，不发新 body 字段。
- `camera_lock`: 布尔；`true` 在提示词末尾加固定锁机位句。
- 不认识的字段、不认识的型号、不支持的组合都会在发请求前拒，报错写清字段名和该型号的限制数字，不会悄悄丢掉。

## 各型号限制（`capabilities.json` → `seedance_models`）

| 型号 | 参考视频 | 参考图 | 输出时长 | edit 目标时长 | task(reference/edit/extend) | draft / from_draft |
|---|---|---|---|---|---|---|
| Seedance-2.5（`doubao-seedance-2-5-260628`、`doubao-seedance-2.5`） | 每段 2–30 秒，合计 ≤30 秒，最多 10 段 | 最多 30 张 | 4–30 秒或 -1 | 4–30 秒；`edit` 时 `duration=-1`、`ratio=adaptive` | 三类都支持；`extend` 也要 `ratio=adaptive` | draft 只支持 480p；from_draft 用 `draft_task.id` |
| Seedance-2.5-flash | 每段 2–30 秒，合计 ≤30 秒，最多 5 段 | 最多 10 张 | 4–30 秒或 -1 | 4–30 秒 | 三类都支持 | 文档只写「Seedance-2.5」支持，flash 按不支持处理（文档未写，不猜） |
| Seedance-2.0 / 2.0-fast / 2.0-mini | 每段 2–15 秒，合计 ≤15 秒，最多 3 段 | 最多 9 张 | 4–15 秒或 -1 | — | 不发 `omni_reference_task_type`（文档写只支持 2.5 系列），传 `task` 会拒 | 不支持 |
| 其它型号 | 直接拒（文档快照外不猜） | — | — | — | — | — |

- **互斥组合**：首帧 / 首尾帧（`first_frame` / `last_frame`）和全模态参考（`refs` 参考图、`reference_videos` 参考视频）互斥，文档原文是三种场景不可混用。同时给会在发请求前拒。
- 参考视频本地时长用 `ffprobe` 读真实时长后校验单段和合计；公网 URL 读不到本地时长，跳过时长校验（数量仍校验），文档未写远程探测办法。
- 样片 `draft_task.id` 有效期：2026-10-28 10:00（UTC+8）起创建的有效期 14 天，此前 7 天；过期不能再转正，文档未写自动重发。

## 记录与 dry-run

- `calls.jsonl` 每次真实调用一行：完整 `prompt`（不截断）和 `prompt_sent`（加了 region / camera_lock / 目标提示后的最终提示词）、`references`（顺序、作用、本地路径、`sha256`/`bytes`，地址脱敏）、`seed_requested` / `seed_returned`、`task_id`、`draft_id`（样片号，含 `from_draft` 来源）、`model`、`duration`、`draft`（是否样片）、`from_draft`。地址里的 token / query 不写进文件。
- `--dry-run` 打印将要发出的完整请求体（prompt 全文、所有 content 块、新字段），地址里的令牌打码成 `?<已打码>`；不发生成请求、不写 `calls.jsonl` 和 payload 文件，也不执行 `upload_cmd`：本机参考视频的位置写 `<上传后填：路径>`，并列出「真跑时会上传这几个文件」。真跑时同一段本机视频只上传一次。

## 文档没写清 / 本入口的假设（真发前留意）

- 接口快照**没有**区域参数：`region` 只翻成提示词位置句，`frames` 也只写进提示词。
- 接口快照**没有** `target_video` 字段：映射成 `reference_videos` 里的一段 + 提示词 `@视频N`；`edit` 的 4–30 秒限制用本地 `ffprobe` 校验本地文件，URL 没测。
- 「Seedance-2.5 样片模式」那页不在快照里：转正时哪些参数复用、哪些禁止重复传、哪些可重写，**文档未写**，本入口不自行加限制，照常按任务文件字段拼请求。
- `draft` / `draft_task` 文档「模型支持」只点名标准 Seedance-2.5，没写 flash；按只支持标准版处理。
- 2.0 文档说支持参考式编辑/延长，但没有 `omni_reference_task_type` 参数和 edit 时长规则（文档未写），本入口只在 2.5 系列接收 `task`。
- 新字段任务不写 `duration` 时沿用适配器旧默认 5 秒（接口文档 2.5 默认 -1）；`task=edit` 例外，自动为 -1。
- `upload_cmd` 是本技能的接口约定（命令后接路径、stdout 回地址），网关以后若有正式上传接口，把它包成一条命令即可。


## 还没在真实网关上核过的

- 这些字段的请求体拼装、型号与时长限制、本地 `upload_cmd`、任务记录，由 `gen.py --dry-run` 和本地检查覆盖。
- 真实网关上的这些事还没核过，真发前留意：`draft_task` 转正时哪些参数复用、哪些禁止重复传；真接口返回的 `seed` / `duration`；网关对 `omni_reference_task_type` 和 `draft` 的接受情况。
