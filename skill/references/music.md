# 配乐法式：模型出素材，代码量结构、对时、编排

总原则：生成模型只负责出音乐素材。代码把素材的结构量出来，再让音乐对上片子里的事件。所有剪辑只落在拍或小节的边界上。
agent 听不见，所以「听」这一步要先变成能看的东西：数字、波形图、能量曲线、标注图。最后仍由人来听、来定。

## 一、先定音乐要对上的事件（事件表）

从 BRIEF 和剪辑表里列出片子上的锚点：

| 锚点 | 例子 |
|---|---|
| 开头钩子 | 第 0 秒就有声音，不淡入 |
| 压 → 燃的转折 | 停顿，或者抽空 |
| **wow 那一下** | 爆点，正好落在 wow 镜头的剪点上 |
| 片名 / 字出现 | 正在响的声部一起停下 |
| logo 最后一拍 | 配乐落在这一拍，然后自然衰减，不硬断 |

再加上**节奏规则**：剪点对准起音（误差 ≤1 帧，24fps 下约 42ms），每 1–2 小节换一次景。

## 二、素材从哪来（两种法式，按能力来源选）

**A. 整轨法式**：生成一整段，结构写进提示词，代码负责对时。

- 什么时候用：只有整轨型的来源，比如视频模型自带的音轨，或 ACE-Step、ElevenLabs Music 这类整段生成。
- 提示词里写清楚：
  - 弧线：先压，停一下，再燃起来；
  - 配器、BPM、拍号、大概多少小节；
  - 要生成得比片长更长，留出剪辑的余量。
- 一次出 2–4 条候选，用 `score.py analyze` 看各自的结构（爆点、停顿、段落），把图和数字交给人挑。
- 如已安装 ACE-Step，可按其公开文档单独生成器乐，将 WAV 存入项目 `audio/`，不经 `gen.py`。示例：钢琴和木吉他，4/4 拍，100 BPM，C 大调。跑 `score.py analyze` 并试听，不把提示词当成实际节拍：实测 25 条里 4 条调不对、2 条速度差很多。各家音乐模型能不能商用见 `capabilities.md` 末尾。
- 缺点：配器不可控，可能整条风格不对。

**B. 分段法式**：

- 同一组风格词、锁同一 BPM / 调 / 拍号，按段落分别生成（每段配器词不同），每段出 2 条挑。
- 用 `score.py splice plan.json` 按小节线取整小节接起来，或往已有配乐的某小节线插整小节（`base` + `at_bar`）。速度不稳、对不上 BPM 的 take，以及不在小节线上的段，它直接拒收。
- 每段都能换配器，后半程不会一个调子到底。例如转场处让木吉他接替钢琴，保留主题与节拍。

两种法式可以混用：整轨做底，在爆点、片名那几处插一段。

## 三、量结构（`score.py analyze`）

量出这些东西：

- BPM、拍点、小节线；
- 起音的时间和强度；
- 能量曲线、亮度曲线；
- 段落边界；
- 候选爆点：能量或亮度突然上升的地方；
- 候选停顿；
- 有效结尾。

输出 `music.json` 和一张标注图。参考片的配乐也用同一个命令量，把「感受」翻译成机制。比如「越来越燃」在参考片里，靠的是起音越来越密、亮度越来越高，不是另外加一层心跳声。

## 四、对时（`score.py conform`）

```
score.py conform audio/take2.wav --to 24 --timeline timeline.json \
  --anchor cut:s09=hit --anchor end=end -o audio/score.wav --report study/conform.md
```

- 每个锚点写成 `片子时间=音乐事件`。片子时间可以写秒数、`cut:<镜头id>` 或 `end`；音乐事件可以写 `hit`、`stop`、`section:N`、`bar:N`、`t:秒`、`end`。
- 只在小节边界上做编辑：
  - 两个锚点之间，删掉整小节，或循环整小节，选能量平稳的段落内部，避开爆点；
  - 剩下不到一拍的差值，用 ≤3% 的保调伸缩补齐；
  - 拼接处做 25ms 交叉淡化：两边相关用等增益，不相关用等功率（score.py 自动选）。
- 结尾不能硬断：落在最后一拍之后自然衰减；素材的尾巴不够长，就补一段指数衰减。
- 报告里写清楚：每个锚点的误差（ms）、删了或循环了哪些小节、伸缩比例。
- **不是任意秒数都能对任意事件。** 锚点之间只删/循环整段（默认整小节，可退到半小节、单拍；`--bars-only` 收紧到只整小节），音乐事件只能按顺序往后走、不倒序；剩下的差用 ≤3% 的保调伸缩补（`--max-stretch` 默认 0.03）。算出来要伸缩超过上限，conform 直接报错并给出出路：挪片子锚点、放宽 `--max-stretch`（超过 3% 可能听得出）、或去掉 `--bars-only` 允许更小的编辑（确认可接受才用 `--allow-miss` 照出）。所以先量好小节和 hit 位置，挑能自然对上的锚点；对不上的（想把某秒硬对到第二个 hit）换 hit 或挪锚点，别硬拉。
- `hit` / `stop` 是 analyze 自动找的候选点，不是精确起音：位置可能和 RMS/能量曲线上的真实大跳差约 0.1 秒（2–3 帧），conform 后重跑 analyze，hit 标的秒数也可能前后差 0.3 秒左右。报告里的计划/实测误差是对锚点计划而言，不等于鼓点真的落在剪点上；对时后沿能量曲线核一遍，别只信 `hit` 标签。

## 五、反过来让画面对音乐（`score.py snap`）

- 列出每个剪点离最近起音的距离，超过 1 帧的标出来，并建议挪几帧。
- 画面剪点和音乐对时要来回调：先用 conform 把大锚点对上，再用 snap 修小剪点。
- `snap` 的 `--music` 要的是 analyze 产出的 `music.json`（量**片子里实际用的那条配乐**：conform 输出后再 analyze 一遍），不是 wav/视频文件（传音频文件读不成 JSON 直接报错）。`--offset` 是配乐在片子里从第几秒进。它只给建议、不改文件：`score.py snap --timeline out/timeline.json --music audio/score.music.json -o study/snap.md`。

## 六、音效

- 优先用真实录音（Freesound CC0，或者自己录）。每个文件的出处和许可证都记进 `audio/sfx/SOURCES.txt`。
- 电子合成的音效容易让人出戏。实在要合成，先让人听过再定。

## 七、混音和交付

- 片名那一帧，正在响的声部一起停下。画面可以硬切，配乐要跨过黑场。
- 成片响度 -14 LUFS（误差 ±1），真峰值 ≤ -1 dBTP，用 `check.py` 检查。
- **小样的音轨门量小样本身。** 9 秒小样取整轨开头时，开头段落天然偏轻；整轨压到 -14 LUFS 不代表切出来的小样也 -14。`check.py <小样> --dur <小样秒> --lufs -14` 量的是交给它的那个文件，不过就单独给小样做响度（两遍 loudnorm）再交，别拿整轨读数代替。
- 配乐有没有变化用 `scripts/music_change.py` 量：逐小节看配器、旋律型、频段进出，连续 6 小节以上没变化就 FAIL；加 `--ref` 可以和参考片比变化率。
- **`music_change.py` 报的平段怎么落地。** 它的修法是「在 X 秒附近加一层或撤一层」：在 conform 完的配乐 wav 上，对平段里的一整小节（或其中一段）用代码撤层/加层，写回 24-bit wav，重跑 `music_change.py` 看平段是否缩短，成片重混后再跑 `check.py` 看响度/真峰值是否还在门内，再交人听。最小撤层例（把 28.8–31.2s 那一小节做成高频撤层：1800Hz 四阶低通、幅度 ×0.78，窗口两边各 25ms 用 sin² 交叉淡化；`a`/`b` 按本片小节线填，换曲子/换锚点要重填）：

  ```python
  #!/usr/bin/env -S uv run --script
  # /// script
  # requires-python = ">=3.11"
  # dependencies = ["numpy", "scipy", "soundfile"]
  # ///
  from pathlib import Path
  import numpy as np, soundfile as sf
  from scipy.signal import butter, sosfilt

  src = Path("audio/score_conform.wav"); dst = Path("audio/score_breakdown.wav")
  x, sr = sf.read(src, always_2d=True)
  a, b = int(28.8 * sr), int(31.2 * sr)          # 要撤层的那一小节
  low = sosfilt(butter(4, 1800 / (sr / 2), btype="low", output="sos"), x, axis=0) * 0.78
  fade = int(0.025 * sr); r = np.sin(np.linspace(0, np.pi / 2, 2 * fade)) ** 2
  out = x.copy(); out[a:b] = low[a:b]
  out[a - fade:a + fade] = x[a - fade:a + fade] * (1 - r[:, None]) + low[a - fade:a + fade] * r[:, None]
  out[b - fade:b + fade] = low[b - fade:b + fade] * (1 - r[:, None]) + x[b - fade:b + fade] * r[:, None]
  sf.write(dst, out, sr, subtype="PCM_24")
  ```

  撤的是频段/层次，不是重新生成音乐；有变化不等于好听，仍要人听完再定。
- AI 盲听（让几家多模态模型听一轮）只作参考，它们会被历史分数锚住。最后由人听了定。
- 当前能用哪些音乐来源，跑 `doctor.py` 看 `aud.music`：「整轨」和「可控」两种都有，A、B 两条路都能走；只有「整轨」，就只能走 A 法式。
