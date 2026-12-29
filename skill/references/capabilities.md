# 能力：按类型看，不按供应商看

开工第 0 步先跑 `uv run --script skill/scripts/doctor.py --film <片型>`，按能力自检。
- 一项能力只要有任意一个能用的供应商，就算「有」，同类里别的供应商没配不算缺口。比如文生图已经有了，Seedream 没开通就不用管。
- 一个能用的都没有，才算「缺」。必配能力缺了就停下来，让人去配；建议级的缺了，列出来让人决定。
- 「部分」：能力有，但缺一个关键的子能力。要写清楚缺的是什么、影响哪一步、有没有绕法。

供应商目录见 `scripts/capabilities.json`。`uv run --script skill/scripts/doctor.py --init` 可生成本地配置 `~/.config/codetovideo/config.json`。优先用已授权的直连接口，例如 `openai:image`、`ark:seedance`。

可选 `mopass:*` 网关要先有地址：用户在板子的「模型」里填，确认后马上生效；启动进程的环境里设了 `MOPASS_BASE_URL` 就以它为准。只收 HTTPS 源站（如 `https://gateway.example.org`，可带端口，无路径、用户名或查询串）；在板子上填时后面带 `/v1` 之类也行，会去掉路径，只留域名让用户确认；在板子上填的，本机、内网和查不到的地址不收。项目文件和 `--env-file` 里写的地址一律不认。在板子上换了地址，原来的密钥不会发给新地址，要在板子的「模型」里重新填；只改密钥文件，或用 `--env-file`、`ctv.json` 带进来，都不管用（第一次填地址时，密钥文件里的照常能用）。在启动环境里换 `MOPASS_BASE_URL`，密钥会跟着去新地址，不做区分。只使用独立网关密钥 `MOPASS_API_KEY`、`MOPASS_VIDEO_AUTH`（Seedance、HappyWan）、`MOPASS_IMAGE_AUTH`。网关的 `--probe` 仅请求 `GET /v1/models`。用户在板子上点「保存」或「测一下」，也会把密钥发给对应服务商做一次免费查询；没有免费查询的服务商不发。

## 能力清单

| 能力 | 干什么用 | 关键子能力 | 缺了怎么绕 |
|---|---|---|---|
| `img.gen` 文生图 | 底图、候选、首帧 | — | 没有绕法，必配 |
| `img.ref` 参考图、改图 | 修首帧的结构、统一角色和风格 | — | 重新生成，靠挑 |
| `vid.i2v` 图生视频 | 生成镜头：人、手、环境、有视差的运镜（锁首帧，形式才守得住） | **草稿档**（只有 Seedance 2.5 的 `draft: true` 480p 样片，用 `from_draft` 升正片） | 没有草稿档就直接出正片档；Seedance 2.0 可普通 `resolution=480p` 出低分辨率成片，但不能草稿升正片 |
| `vid.flf` 首尾帧 | 生成镜头和代码镜头的接力（见 blend.md 第 2 节第 4 条；首尾帧只用贴真内容之前的干净底图，录屏帧不发） | — | 只锁首帧，尾帧取生成视频的最后一帧给代码镜头接 |
| `vid.t2v` 文生视频 | 少用：没锁首帧，形式容易漂；也接参考视频 / 编辑 / 延长 / 样片转正 | — | 先图后视频 |
| `vid.edit` 改视频 | 他圈了一处，只改那一处（circle.md）；`circle_edit.py plan` 会写好任务 | HappyWan（Mopass / 百炼直连）、BACH（本地素材先上传） | 整镜重拍 |
| `aud.music` 配乐 | 见 music.md | **可控来源**（独奏、单击、分轨）vs **整轨**（一整段，配器不可控） | 只有整轨时走 music.md 的 A 法式，但只能在配器上碰运气 |
| `aud.sfx` 音效 | 打击、环境声 | — | 手动下 Freesound CC0 实录 |
| `aud.tts` 配音 | 口播片 | — | 口播片必配 |
| `asr` 转写 | 口播对字幕、按词剪、refscan 逐字时间戳和 `--around`（scripts/asr.py：VAD 人声门 + mlx-whisper，权重可放执行机，路由写 `whisper@<主机>`） | — | 口播片必配；参考片没有就只能按秒看 |
| `local.ffmpeg` | 解码、编码、响度 | 有没有 drawtext、libass | 文字一律用 PIL 画 |
| `local.python` | 全部脚本 | uv，或带 numpy、opencv、pillow、librosa 的 Python | 必配 |
| `local.text` | 画中文字 | 系统里要有 CJK 字体 | 必配 |
| `local.blender` | 产品镜头不走样、3D 镜头 | 照 `references/product.md`；由负责人在「模型」→「高阶功能」里打开，自动下载，导演不自己装 | 片子里没有标签、瓶形不能错的镜头就不需要 |
| `local.node` | HTML、Canvas 动效层，HyperFrames | — | 用 Python 画 |

## 片型决定哪些必配

| 片型 | 必配 | 建议 |
|---|---|---|
| `promo`（生成素材为主的宣传片） | img.gen、vid.i2v、local 基础 | img.ref、vid.flf、vid.edit、aud.music（可控来源） |
| `code`（纯代码片） | local 基础 | aud.music |
| `3d` | 加 local.blender | — |
| `voice`（口播） | 加 aud.tts、asr | — |
| `ui`（真 App 录屏片） | local 基础，加录屏素材 | aud.music |

片型可以组合，例如 `--film promo,3d`。

## 选视频模型和接入兼容服务

`routes` 选适配器，`models` 按适配器 ID 选型号。优先级：任务 `model` > 项目 `ctv.json` 的 `models` > 本机 `~/.config/codetovideo/config.json` 的 `models` > 适配器默认型号。`doctor.py --json -` 看本机生效型号；项目以 `gen.py … --dry-run` 请求体为准。预设 ID 见 `scripts/capabilities.json` 各适配器的 `presets`，不是白名单。

```json
{
  "routes": {"vid.i2v": ["ark:seedance"], "vid.edit": ["dashscope:happywan"], "vid.t2v": ["studio:video"]},
  "models": {"ark:seedance": "doubao-seedance-2-6-261215", "bach:video": "Bach-1.0-Pro-Ads"},
  "custom_adapters": {
    "studio:video": {
      "protocol": "ark", "model": "my-video-id", "presets": ["my-video-id"],
      "base_url": "https://gateway.example.org/api/v3", "env": ["STUDIO_VIDEO_KEY"],
      "caps": ["vid.t2v", "vid.i2v"], "label": "工作室视频", "outdir": "studio-video"
    }
  }
}
```

**只在本机配置或明确指定的可信 `--config` 里定义 `custom_adapters`**。自动读取的项目 `ctv.json` 可选路线、写 `models`，也可只改已有自定义适配器的 `model`，不可新设适配器、地址或密钥变量。`env` 只列变量名，值放进程环境或 `--env-file`；指定公网 HTTPS `base_url` 时必须写 `env`（免密写 `[]`）。地址可含路径前缀，不含账号、查询串或片段。用独立的密钥，不要把另一家服务的变量名指向新地址。

协议 `ark`、`dashscope`、`bach`、`h3` 分别追加 `/contents/generations/tasks`、`/api/v1/services/aigc/video-generation/video-synthesis`、`/video/v2`、`/v2/video_generation`。不写地址和密钥变量时，`ark`、`dashscope`、`h3` 默认走已配置的 Mopass，`bach` 走 BACH 直连。默认能力为 `vid.i2v`、`vid.flf`、`vid.t2v`，`dashscope` 和 `bach` 另有 `vid.edit`。请按服务实际支持范围缩减 `caps`。没列人民币价格的型号或自定义适配器，预算显示未知，不代表免费。

- **HappyWan**：`mopass:happywan` 或阿里百炼直连 `dashscope:happywan`（`DASHSCOPE_API_KEY`），可选 `HappyWan` / `HappyWan-Prime`。两条路用同一份[协议](https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference)，直连参考视频优先用 `ref_videos` 公网 URL；Mopass 实测可用本地视频不代表直连也支持。Prime 未列价。
- **Video Rebirth BACH 1.0**：`bach:video`（`BACH_API_KEY`），可选 `Bach-1.0-Pro`、`Bach-1.0-Pro-Ads`、`Bach-1.0-Pro-Film`。[文生/首尾帧](https://www.bach.art/api/docs/create_task) 5–16 秒；参考生成 4–30 秒，`refs`、`reference_videos`、`reference_audios` 与首尾帧互斥。`vid.edit` 写 `video`，时长、比例跟原片。支持 480p、1080p（默认）、4k，`seed` 为 1–100000，默认带音轨。本地文件真跑时[上传到服务方](https://www.bach.art/api/docs/upload_references)，试跑只列待传文件。[官方美元价](https://www.bach.art/api/docs/pricing)不折算人民币。
- **MiniMax H3**：`mopass:h3`（`MOPASS_API_KEY`）默认 `MiniMax-H3`；其他 H3 兼容服务用 `protocol: "h3"`。

## Seedance 2.5 / 2.6：参考视频、编辑、延长；2.5 样片转正

`mopass:seedance` 默认 2.0，`ark:seedance` 默认 2.5（`ARK_API_KEY`）。[2.6](https://docs.volcengine.com/docs/ark/seedance-2-5-and-2-6?lang=zh) 支持 720p、1080p、4k，参考图最多 30 张；2.6-flash 只支持 720p、1080p，参考图最多 10 张。两者都不支持 480p 或样片转正。

同一个 `gen.py` 入口，在任务文件里加字段（用法、例子、文档未写项见 `references/reference-video.md`）：

- `reference_videos: [{path|url, role?}]`：公网 URL 直接发；本地路径真跑时必须先经 `upload_cmd`（配置项或任务参数，stdout 回公网地址）变公网地址，没配就拒；不许 data URL。`--dry-run` 不执行上传，地址先写 `<上传后填：路径>` 并列出待上传文件。
- `task: "reference" | "edit" | "extend"` 发成 `omni_reference_task_type`；`target_video` 标被编辑/延长的视频；`edit` 要求目标时长 4–30 秒（ffprobe）、`duration=-1`、`ratio=adaptive`；`extend` 要求 `ratio=adaptive`。
- `draft: true`（仅 480p）出样片；`from_draft: "<样片任务号>"` 在 `content` 里放 `draft_task.id` 把样片升成正片。**只有 Seedance 2.5 支持 `draft`/`from_draft`**；Seedance 2.0 可以用普通的 `resolution: "480p"` 出低分辨率成片（按 480p 计价，仍是正片，不能无损升更高分辨率）。样片任务号 2026-10-28 10:00（UTC+8）起创建的有效期 14 天。
- `seed`：请求带 `seed`，接口返回的实际种子记进 `calls.jsonl`。
- `region: {box, frames?, say}`：文档快照**没有区域参数**（文档未写），翻成提示词位置描述并保留原话。
- `camera_lock: true`：提示词末尾加固定锁机位句（`providers/common.py` 的 `CAMERA_LOCK_TEXT` 是唯一定义）。
- 短镜不够 `edit` 最短 4 秒：用 `plan_edit_window()`（`providers/common.py`，`gen.py` 可 import）在原片里向两边取干净余量，回 `send` 和 `trim` 对应关系；不跨禁用区间。

按型号限制（`scripts/capabilities.json` 的 `seedance_models`，发请求前校验，报错带限制数字）：

| 型号 | 参考视频每段 / 合计 / 段数 | 输出时长 | `edit` 目标时长 | `task` | `draft` / `from_draft` |
|---|---|---|---|---|---|
| Seedance-2.6（`doubao-seedance-2-6-261215`） | 2–30s / ≤30s / ≤10 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 不支持 |
| Seedance-2.6-flash（`doubao-seedance-2-6-flash-261215`） | 2–30s / ≤30s / ≤5 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 不支持 |
| Seedance-2.5（`doubao-seedance-2-5-260628`、`doubao-seedance-2.5`） | 2–30s / ≤30s / ≤10 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 支持（draft 480p） |
| Seedance-2.5-flash | 2–30s / ≤30s / ≤5 段 | 4–30s 或 -1 | 4–30s | reference/edit/extend | 文档只写标准版，未写 flash（按不支持） |
| Seedance-2.0 / 2.0-fast / 2.0-mini | 2–15s / ≤15s / ≤3 段 | 4–15s 或 -1 | — | 不支持 | 不支持 |
| 已明确配置的未知型号（本地保护范围，服务方是否支持需另查） | 1–60s / ≤60s / ≤10 段 | 1–60s 或 -1 | 1–60s | reference/edit/extend | 不支持 |

陌生型号通过 `models`、自定义适配器的 `model` 或单次任务 `custom_model: true` 明确启用；只在任务里写陌生 `model` 会拦下，避免拼错即发单。可按目录的 `profiles` 结构在配置 `seedance_models` 里补型号限制，优先于内置规则。

Seedance 2.0 / 2.0-fast / 2.0-mini 的 `resolutions` 含 `480p`、`720p`，可用普通 `resolution: "480p"` 出低分辨率成片；它们只是不支持 `draft: true` / `from_draft`（样片转正只有 2.5 支持）。

互斥：`first_frame` / `last_frame`（图生视频-首帧 / 首尾帧）和全模态参考（`refs` / `reference_videos`）不可混用。不认识 / 不支持的字段直接拒，不悄悄丢。`--dry-run` 打印完整请求体、地址里的令牌打码，不执行 `upload_cmd`（本机视频写占位并列出待上传文件）；`calls.jsonl` 记完整提示词、全部参考摘要（本地路径 + sha256 + 作用、地址脱敏）、请求和返回的种子、任务号、样片号、型号、时长、是否样片。

## 探测规矩

- **探测只走免费的 GET 接口**（列模型、查账户、本地 health），白名单写死在 capabilities.json。没有免费接口的供应商，只检查 key 在不在。
- **绝不为了探测去 POST 生成接口。** 有的网关会把空请求也受理成一个任务。
- 「实测过」的意思是：真实生成调用成功过。`gen.py` 每次成功后写一条记录到 `~/.config/codetovideo/verified.jsonl`（按（适配器, 能力）记，带 `cap`），doctor 读这份记录显示这一项能力「最近一次在哪天、用哪个模型跑通」。
- **自检报「有 / tested」不等于这一路真能出图。** `doctor.py` 对 `img.ref` 这类能力只看适配器有没有 key/登录、目录里标的适配器状态（`codex-cli` 只看 `codex login status`）；实测记录按（适配器, 能力）认，目录里标 `tested` 也只对单能力适配器直接算数：多能力适配器（如 `codex-cli` 同时挂 `img.gen` / `img.ref`）没有对应能力记录的那项显示为 `implemented`，不再拿另一项的成功给这一项背书。旧格式记录没写 `cap`，只到适配器级：单能力适配器仍算数，多能力适配器不认。获准生成后，首次使用 `img.ref` 可用最小调用确认（最短提示词 + 一张小参考图），成了再排进分镜；自检说可用却出不来，就按缺口绕：改走 `img.gen` 重新生成靠挑，别把整批首帧压在它上面，并把自检误报记下来。

## 续等（`--resume`）

先在 `<proj>/gen/calls.jsonl` 核对上一次调用的 `task`、`adapter` 和 `task_id`。用变量拼命令时先判空：`[ -n "${tid:-}" ] && python3 "$scripts/gen.py" "$proj" "$jobs" "$name" --resume "$tid"`。没有有效任务号就停，不能去掉 `--resume` 重跑：上次可能已扣费，找不到号要先问用户是否重新生成。同一条命令里每个任务名只写一次，重复会整批拒绝。

`gen.py … <任务名> --resume <task_id>` 只按任务号查询并取回旧任务，不创建新任务；create 一返回任务号就立刻写进 `<proj>/gen/calls.jsonl`，超时报错里带完整的续等命令。能续等：Seedance、H3、HappyWan（含百炼直连）、BACH 和上述四种视频协议的自定义适配器。不能续等（一次性返回，没有任务状态可查；带 `--resume` 会在发出任何请求前报错退出）：图片（`mopass:image`、`openai:image`、`codex-cli`、`ark:seedream`）、音乐/音效（`openrouter:lyria`、`elevenlabs:music`、`elevenlabs:sfx`）。

网关地址在出片途中换了，正在跑的那条会用原来的地址和密钥跑完，不用管它。断了的任务照常用 `--resume` 接着等，会自动用创建它时的地址和密钥；如果提示那边的密钥找不到了，请用户在「模型」里换回原来的地址、填上那边的密钥，再接着等，别重新生成。

## 选供应商的顺序

1. 适配器跑通过的，优先于只写好没跑过的；只有目录信息、还没写适配器的不能直接用，第一次用之前要先照文档写适配器，并实测一次。
2. 在预算与授权范围内按画质、控制能力、延迟和成本选择。
3. 内容审核拒绝后停下并解释原因；不换服务或重复提交来规避审核。

## 生成与验收建议

- 视频：每段写明地点、主体位置、动作次数、机位和结束状态。先核对底图，生成后用 `qc_clip.py` 检查。
- 图像：正文、品牌文字和数字留给本地合成，不依赖模型逐字复现。
- 音乐：分段共用速度、调性和拍号，逐段换配器。用 `score.py analyze` 核对，再试听。

## 各模型会出什么状况，怎么办

「实测」是做片时碰到的，次数不多，换了版本要重试；「文档」是官方页面写的，2026-12-22 查过。

**Seedance**
- 参考图里有的东西一定会画出来，提示词写「没有手机」压不住。先把它从参考图里去掉再发。（实测，2.0）
- 一条里能拍多镜（试过 10 秒以内）。写明「一共 N 个镜头，按顺序硬切」，再逐镜写景别、主体位置、起止状态。每条开头重写地点和上一条的结束状态，不然接不上。（实测，2.0）
- 含真人脸的参考图、视频不能直接传，要用平台的虚拟人像、已授权的真人素材，或部分模型自己生成的含人脸成品。（[文档](https://www.volcengine.com/docs/82379/1520757?lang=zh)，2.0、2.5、2.6）
- 画得太像现成角色，成片会被拦（`OutputVideoSensitiveContentDetected`）。停下说明原因，把形象改成原创的，问过再生成。（实测）
- 慢镜头可能隔几帧跳一下，肉眼难发现。看 `qc_clip.py` 密条上的可疑帧是否等距。（实测）
- 2.0-fast 收到过 10–40 fps 浮动的片子，[文档](https://www.volcengine.com/docs/82379/1366799?lang=zh)写的是固定 24 fps。先用 `ffprobe` 看帧率，不稳就交给 `assemble.py` 规整，别直接按帧号剪。
- 排队或超时别重发，用 `--resume` 取。任务默认 48 小时过期，任务号能查 7 天，成片链接 24 小时失效。（[文档](https://www.volcengine.com/docs/82379/1521309?lang=zh)）
- 2.5 的参考视频、编辑、延长和样片转正照文档接好，只离线验过。获准后先跑一条最短的。

**HappyWan**
- 首帧守得比 Seedance 紧，动得更保守。动作写清谁、做什么、几次，运镜写明方向和幅度。（实测，同图同词 7 组）
- 线条比底图更硬，和别家的镜头混剪，剪点会跳一下质感。一部片尽量只用一家。（实测）
- 一次提交十几条，有的会排半小时以上。分批提交，超时用 `--resume`。（实测）
- 偶尔创建成功却一直查成 `UNKNOWN`（实测 12 条里 1 条）；任务号超过 24 小时也会这样（[文档](https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference)）。先 `--resume` 再查一次，仍没有就问用户要不要重新生成，上次可能已计费。
- 改现成的视频（`vid.edit`）：动作、构图、人物守得住，换颜色、加东西、去东西都照做；整个画面会偏一点色、颗粒被抹掉，所以只取改的那一块，由 `circle_edit.py` 贴回原片。收 2–45 秒、24–60 帧，画幅和时长只能跟原片（[文档](https://www.alibabacloud.com/help/zh/model-studio/happywan-video-generation-api-reference)）。帧数不是 4 的倍数加 1 会少回来几帧（实测 100 帧回来 97，补到 101 就是 101）。文档说视频只收网址，经 Mopass 直接装进请求里也收（实测到 14 MB）。
- 别拿它配乐：要 100 BPM，20 条量出来是 90–191。（实测）

**MiniMax H3**
- 提示词里禁止的东西照样会画。首帧里就别留，出片后逐帧看，修掉或裁掉。（实测）
- 5 秒内能快切 3–6 刀，短镜头适合从里面截。（实测）

**ACE-Step 1.5**
- 速度和调性多半听话，但会漏：25 条里 4 条调不对、2 条速度差很多（自动判读，没逐条听）。
- 不能指定第几秒发生什么。先定速度和小节数，再按小节线接。（实测）

## 许可证：商用前看这几条

2026-12-22 查过，以官方页面为准。

| 工具 | 能不能商用 |
|---|---|
| Remotion | 个人、非营利组织、3 人以内的公司免费，可商用；4 人起要[公司许可](https://www.remotion.dev/docs/license/pricing)。5.0 起[合同工和创始人也算人数](https://www.remotion.dev/docs/license/5-0-changes) |
| MusicGen | [官方权重](https://huggingface.co/facebook/musicgen-large)是 CC-BY-NC 4.0，不能商用 |
| Stable Audio 3.0 | 年营收不超过 100 万美元，按[社区许可](https://stability.ai/community-license-agreement)可商用，要先登记；超过要[企业许可](https://stability.ai/license) |
| ACE-Step 1.5 | [代码](https://github.com/ace-step/ACE-Step-1.5/blob/main/LICENSE)是 MIT，[模型页](https://huggingface.co/ACE-Step/Ace-Step1.5)写明生成的音乐可商用 |
| Suno | 免费档[只限非商业](https://suno.com/terms)，订阅期间做的歌[可商用](https://help.suno.com/en/articles/2416769)。[官方接口](https://platform.suno.com)本技能没有接 |
| GSAP | [免费，含商用](https://gsap.com/community/standard-license/)；不能拿去做和 Webflow 竞争的免代码动画工具 |
