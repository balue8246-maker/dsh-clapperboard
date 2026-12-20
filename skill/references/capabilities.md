# 能力：按类型看，不按供应商看

开工第 0 步先跑 `uv run --script skill/scripts/doctor.py --film <片型>`，按能力自检。
- 一项能力只要有任意一个能用的供应商，就算「有」，同类里别的供应商没配不算缺口。比如文生图已经有了，Seedream 没开通就不用管。
- 一个能用的都没有，才算「缺」。必配能力缺了就停下来，让人去配；建议级的缺了，列出来让人决定。
- 「部分」：能力有，但缺一个关键的子能力。要写清楚缺的是什么、影响哪一步、有没有绕法。

供应商目录见 `scripts/capabilities.json`。`uv run --script skill/scripts/doctor.py --init` 可生成本地配置 `~/.config/codetovideo/config.json`。优先用已授权的直连接口，例如 `openai:image`、`ark:seedance`。

可选 `mopass:*` 网关必须在可信启动进程环境中设置 `MOPASS_BASE_URL`，值为 HTTPS 源站（如 `https://gateway.example.org`，可带端口，无路径、用户名或查询串）。不能在项目、`--env-file` 或面板中设置地址。只使用独立网关密钥 `MOPASS_API_KEY`、`MOPASS_VIDEO_AUTH`（Seedance、HappyWan）、`MOPASS_IMAGE_AUTH`。网关的 `--probe` 仅请求 `GET /v1/models`。

## 能力清单

| 能力 | 干什么用 | 关键子能力 | 缺了怎么绕 |
|---|---|---|---|
| `img.gen` 文生图 | 底图、候选、首帧 | — | 没有绕法，必配 |
| `img.ref` 参考图、改图 | 修首帧的结构、统一角色和风格 | — | 重新生成，靠挑 |
| `vid.i2v` 图生视频 | 生成镜头：人、手、环境、有视差的运镜（锁首帧，形式才守得住） | **草稿档**（Seedance 2.5 的 `draft: true` 480p 样片，用 `from_draft` 升正片） | 没有草稿档就直接出正片档 |
| `vid.flf` 首尾帧 | 生成镜头和代码镜头的接力（见 blend.md 第 2 节第 4 条；首尾帧只用贴真内容之前的干净底图，录屏帧不发） | — | 只锁首帧，尾帧取生成视频的最后一帧给代码镜头接 |
| `vid.t2v` 文生视频 | 少用：没锁首帧，形式容易漂；也接参考视频 / 编辑 / 延长 / 样片转正 | — | 先图后视频 |
| `aud.music` 配乐 | 见 music.md | **可控来源**（独奏、单击、分轨）vs **整轨**（一整段，配器不可控） | 只有整轨时走 music.md 的 A 法式，但只能在配器上碰运气 |
| `aud.sfx` 音效 | 打击、环境声 | — | 手动下 Freesound CC0 实录 |
| `aud.tts` 配音 | 口播片 | — | 口播片必配 |
| `asr` 转写 | 口播对字幕、按词剪、refscan 逐字时间戳和 `--around`（scripts/asr.py：VAD 人声门 + mlx-whisper，权重可放执行机，路由写 `whisper@<主机>`） | — | 口播片必配；参考片没有就只能按秒看 |
| `local.ffmpeg` | 解码、编码、响度 | 有没有 drawtext、libass | 文字一律用 PIL 画 |
| `local.python` | 全部脚本 | uv，或带 numpy、opencv、pillow、librosa 的 Python | 必配 |
| `local.text` | 画中文字 | 系统里要有 CJK 字体 | 必配 |
| `local.blender` | 3D 镜头 | 只用脚本建场景 | 片子里没有 3D 镜头就不需要 |
| `local.node` | HTML、Canvas 动效层，HyperFrames | — | 用 Python 画 |

## 片型决定哪些必配

| 片型 | 必配 | 建议 |
|---|---|---|
| `promo`（生成素材为主的宣传片） | img.gen、vid.i2v、local 基础 | img.ref、vid.flf、aud.music（可控来源） |
| `code`（纯代码片） | local 基础 | aud.music |
| `3d` | 加 local.blender | — |
| `voice`（口播） | 加 aud.tts、asr | — |
| `ui`（真 App 录屏片） | local 基础，加录屏素材 | aud.music |

片型可以组合，例如 `--film promo,3d`。

## Seedance 2.5：参考视频 / 编辑 / 延长 / 样片转正

同一个 `gen.py` 入口，在任务文件里加字段（用法、例子、文档未写项见 `references/reference-video.md`）：

- `reference_videos: [{path|url, role?}]`：公网 URL 直接发；本地路径真跑时必须先经 `upload_cmd`（配置项或任务参数，stdout 回公网地址）变公网地址，没配就拒；不许 data URL。`--dry-run` 不执行上传，地址先写 `<上传后填：路径>` 并列出待上传文件。
- `task: "reference" | "edit" | "extend"` 发成 `omni_reference_task_type`；`target_video` 标被编辑/延长的视频；`edit` 要求目标时长 4–30 秒（ffprobe）、`duration=-1`、`ratio=adaptive`；`extend` 要求 `ratio=adaptive`。
- `draft: true`（仅 480p）出样片；`from_draft: "<样片任务号>"` 在 `content` 里放 `draft_task.id` 把样片升成正片。样片任务号 2026-10-28 10:00（UTC+8）起创建的有效期 14 天。
- `seed`：请求带 `seed`，接口返回的实际种子记进 `calls.jsonl`。
- `region: {box, frames?, say}`：文档快照**没有区域参数**（文档未写），翻成提示词位置描述并保留原话。
- `camera_lock: true`：提示词末尾加固定锁机位句（`providers/common.py` 的 `CAMERA_LOCK_TEXT` 是唯一定义）。
- 短镜不够 `edit` 最短 4 秒：用 `plan_edit_window()`（`providers/common.py`，`gen.py` 可 import）在原片里向两边取干净余量，回 `send` 和 `trim` 对应关系；不跨禁用区间。

按型号限制（`scripts/capabilities.json` 的 `seedance_models`，发请求前校验，报错带限制数字）：

| 型号 | 参考视频每段 / 合计 / 段数 | 输出时长 | `edit` 目标时长 | `task` | `draft` / `from_draft` |
|---|---|---|---|---|---|
| Seedance-2.5（`doubao-seedance-2-5-260628`、`doubao-seedance-2.5`） | 2–30s / ≤30s / ≤10 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 支持（draft 480p） |
| Seedance-2.5-flash | 2–30s / ≤30s / ≤5 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 文档只写标准版，未写 flash（按不支持） |
| Seedance-2.0 / 2.0-fast / 2.0-mini | 2–15s / ≤15s / ≤3 段 | 4–15s 或 -1 | — | 不支持（文档：`omni_reference_task_type` 仅 2.5 系列） | 不支持 |
| 其它型号 | 拒 | — | — | — | — |

互斥：`first_frame` / `last_frame`（图生视频-首帧 / 首尾帧）和全模态参考（`refs` / `reference_videos`）不可混用。不认识 / 不支持的字段直接拒，不悄悄丢。`--dry-run` 打印完整请求体、地址里的令牌打码，不执行 `upload_cmd`（本机视频写占位并列出待上传文件）；`calls.jsonl` 记完整提示词、全部参考摘要（本地路径 + sha256 + 作用、地址脱敏）、请求和返回的种子、任务号、样片号、型号、时长、是否样片。

## 探测规矩

- **探测只走免费的 GET 接口**（列模型、查账户、本地 health），白名单写死在 capabilities.json。没有免费接口的供应商，只检查 key 在不在。
- **绝不为了探测去 POST 生成接口。** 有的网关会把空请求也受理成一个任务。
- 「实测过」的意思是：真实生成调用成功过。`gen.py` 每次成功后写一条记录到 `~/.config/codetovideo/verified.jsonl`（按（适配器, 能力）记，带 `cap`），doctor 读这份记录显示这一项能力「最近一次在哪天、用哪个模型跑通」。
- **自检报「有 / tested」不等于这一路真能出图。** `doctor.py` 对 `img.ref` 这类能力只看适配器有没有 key/登录、目录里标的适配器状态（`codex-cli` 只看 `codex login status`）；实测记录按（适配器, 能力）认，目录里标 `tested` 也只对单能力适配器直接算数：多能力适配器（如 `codex-cli` 同时挂 `img.gen` / `img.ref`）没有对应能力记录的那项显示为 `implemented`，不再拿另一项的成功给这一项背书。旧格式记录没写 `cap`，只到适配器级：单能力适配器仍算数，多能力适配器不认。获准生成后，首次使用 `img.ref` 可用最小调用确认（最短提示词 + 一张小参考图），成了再排进分镜；自检说可用却出不来，就按缺口绕：改走 `img.gen` 重新生成靠挑，别把整批首帧压在它上面，并把自检误报记下来。

## 续等（`--resume`）

先在 `<proj>/gen/calls.jsonl` 核对上一次调用的 `task`、`adapter` 和 `task_id`。用变量拼命令时先判空：`[ -n "${tid:-}" ] && python3 "$scripts/gen.py" "$proj" "$jobs" "$name" --resume "$tid"`。没有有效任务号就停，不能去掉 `--resume` 重跑：上次可能已扣费，找不到号要先问用户是否重新生成。同一条命令里每个任务名只写一次，重复会整批拒绝。

`gen.py … <任务名> --resume <task_id>` 只按任务号查询并取回旧任务，不创建新任务；create 一返回任务号就立刻写进 `<proj>/gen/calls.jsonl`，超时报错里带完整的续等命令。能续等：Seedance（`mopass:seedance`）、H3（`mopass:h3`）、HappyWan（`mopass:happywan`）、方舟视频（`ark:seedance`）。不能续等（一次性返回，没有任务状态可查；带 `--resume` 会在发出任何请求前报错退出）：图片（`mopass:image`、`openai:image`、`codex-cli`、`ark:seedream`）、音乐/音效（`openrouter:lyria`、`elevenlabs:music`、`elevenlabs:sfx`）。

## 选供应商的顺序

1. 适配器跑通过的，优先于只写好没跑过的；只有目录信息、还没写适配器的不能直接用，第一次用之前要先照文档写适配器，并实测一次。
2. 在预算与授权范围内按画质、控制能力、延迟和成本选择。
3. 内容审核拒绝后停下并解释原因；不换服务或重复提交来规避审核。

## 生成与验收建议

- 视频：每段明确地点、主体位置、动作次数、机位和结束状态。多镜同段时标明剪点顺序。先核对干净底图，生成后用 `qc_clip.py` 检查动作和剪点。
- 图像：正文、品牌文字和数字留给本地合成，不依赖模型逐字复现。
- 音乐：分段共用速度、调性和拍号，再逐段改变配器。用 `score.py analyze` 核对节拍，试听确认。商用前核对模型权重、素材及工具的许可。
