# 借了谁的什么

公开参考与复用范围如下；代码许可和作者署名另见仓库根目录的 `NOTICE`。

## 直接拿来用的

- **zahT3/china**（https://github.com/zahT3/china；代码 MIT，文档 CC BY 4.0，成片 CC BY-NC 4.0）
  - 方法：十步法、人拍板、形式锁、「提示词只写主体」、独奏加编排、按版本保存剪辑表、交接文档。
  - 代码：`scripts/print.py` 里的调色函数照搬 `v5b.grade`；ffmpeg 原始视频管道照抄 `v98.py` 的写法。
  - 那支片子的剪法和片名字形借自 Anthropic 的 Opus 5.5 发布片（作者自己注明了）。本技能只借方法，不借它的画面和字形。
- **OpenVideoHarness（MIT）**：`check.py` 的闪切、孤立帧、色彩标签三项移植自它的 `bin/vh check`（孤立帧在 `tools/isoframes.py`）。

## 设计参考

| 来源 | 借了什么 |
|---|---|
| MattiTynka/Opus-Blender-Motion-Video（MIT） | 中断后先对账再继续、改了上游只作废下游 |
| browser-use/video-use（MIT） | 剪辑决策写成 EDL；剪点前后 ±1.5 秒抽帧自检；派一个专门挑刺的评审 |
| realaman90/ai-film-skills（MIT） | 盲评写清量表、跑两遍看波动；响度 -14 LUFS |
| bclemens96-beep/claude-video-skills（MIT） | 先出静帧再出视频 |
| Yed-13/ai-video-director-skill（MIT） | 每段送去生成之前交给一个新开的审核 agent；480p 选中后再升正片；出问题时按「剪、修、补、重拍」的顺序处理 |
| AniMaker（论文） | 每镜出多个候选，再由评审挑选 |
| heygen-com/hyperframes（Apache-2.0） | 备选：把 HTML 渲染成 MP4，用来做字和动效层；暂未接入 |

## 其他工具

本技能都不依赖，自行接入前留意：[OpenMontage](https://github.com/OpenMontageInc/OpenMontage) 是 AGPL-3.0，改了再分发或做成网络服务，要按同一许可公开源码；Remotion 的收费条件见 `capabilities.md`；托管的视频 MCP 会让素材经过第三方。
