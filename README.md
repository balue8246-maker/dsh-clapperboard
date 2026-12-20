# Clapperboard · 业余导演工作台

**说到「尾巴」时，给一个特写。** 在 DeepSeek Harness 里拆一条参考片，换成自己的口播和画面。换了语速，字幕、特写和提示音也跟着走。

[下载 0.4.3 · Mac](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/Clapperboard-0.4.3-DSH.zip) · [安装与升级](docs/INSTALL.md) · [可重跑的有声工程](examples/radio) · [English](#english)

## 0.4.3 · 跟口播拍

![口播中的尾巴、金色、晚安三个短语触发画面变化](examples/radio/overview.png)

[有声参考](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/reference.mp4) · [第一版](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/voice.mp4) · [放慢第一句](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/slow.mp4) · [只改首镜标题](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/title.mp4)

从「拆参考」点 **跟口播拍**。本机根据镜头变化和原声提出拍法。每镜选自己的口播、主画面和可选特写，输入字幕，选一个只说一次的词。语音识别只定位词时，字幕用你写的原文。选做提示音和背景音乐。可以直接用出镜视频里的声音和画面。

示例用 eSpeak NG 合成普通话做对照。第一句慢下来后，「尾巴」的识别起点从 1.22 秒移到 1.66 秒。对应画面从第 29 帧移到第 40 帧（24 fps，首帧为 0）。后两镜直接复用。第三版改标题，无需再跑语音识别。**每镜一个词窗**，未识别、重复或无法分清边界的词需要重选。未对齐的台词和同音字仍需核对。

此路线需 Apple Silicon、FFmpeg、uv、Python 依赖及本机 MLX Whisper 权重，见[准备说明](docs/INSTALL.md)。插件不代购服务、不自动下载模型。没有模型时可用下面的无声路线。

## 无声图版 · 同一条片试三个开场

![左边是橘子参考片，右边是小鲸灯的三个开场。第 2 秒后收回同一条故事线。](examples/whale/preview.gif)

**橘子里藏着一只小鸡。换成一盏鲸鱼灯，怎么保留揭晓前的悬念？**

| 六秒短片 | 开场 | 第一个节拍词 |
| :--- | :--- | :--- |
| [参考片](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.2/reference.mp4) | 这颗橘子会叫？ | 原创三镜，在 2 秒和 4 秒切开 |
| [A · 猜东西](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.2/v01.mp4) | 小鲸鱼钓到了什么？ | 1.29 秒，最后说出「星星」 |
| [B · 找开关](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.2/v02.mp4) | 开关藏在哪儿？ | 0.00 秒，先指向「尾巴」 |
| [C · 讲故事](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.2/v03.mp4) | 谁偷走了晚安？ | 0.75 秒，让人注意「系在」这个动作 |

画面来自随仓附的[原创插画程序](examples/whale/draw.py)。插件在本机分析参考，按相同的三段节奏，用[新文案](examples/whale/copy.json)和三张新图生成三条 **1080 × 1920、24 fps** 无声短片及配套图文。后两镜相同，方便只比较开场。没有调用生成模型，也没把原片画面剪进新片。

## 先拍一版

1. 需要 Mac、[DeepSeek Harness](https://www.deepseek.com/harness/) 和网络。把[完整安装包](https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.4.3/Clapperboard-0.4.3-DSH.zip)拖进 DSH，说「帮我安装」。之前装过 0.4.2、Beta 2、3 或 3.1，先保存草稿、备份工作区，改说「帮我升级」，不用先卸载。核对来源，确认后才安装。无声图版需要 Chrome、FFmpeg 和 Node.js 22+，详见[依赖说明](docs/INSTALL.md)。
2. 左栏 **Clapperboard → 新片 → 拆参考试拍**。选一条自己有权使用的本地视频，查看分段，再为各镜换图、填标题和说明。没有参考也可以选「一张图做短片」。
3. 选中说明里只出现一次的词，点 **设为节拍词**。字幕逐步出现，到这个词时整句揭示，图片同步放大。换词或改前文，时机跟着变。它按文字、标点和镜头长度估算，**不做语音识别**。
4. 打开 **试三个开场**，再写两套首镜文案。已有的 A 版不用重做，B、C 分别从 A 分支。后续镜头和锁定内容保留，各自导出完整影片。用版本菜单回看；想细改就暂停，圈住那一帧给导演留句话。

## 什么会离开电脑？

- **本地试拍**不需要生成密钥。在运行 DSH 的 Mac 上处理。工程和批注保存在 DSH 数据目录与 `~/Clapperboard/`。有声工程还会保存所选录音、图片、视频、识别结果和镜头缓存，卸载插件不自动清除。最近两条参考片在内存里最多保留 10 分钟，过期后仍能看取样，重新导入才能再听原声。初装需下载依赖，首次「换个角度」可能下载深度模型。
- **导演与云服务**是可选的。把内容发给导演会交给所选对话模型；生成素材、通过 TikHub 读取支持的公开链接可能把相应内容发送到服务商并计费。只在设置界面配置自己的密钥，别贴进对话或提交到仓库。

## English

Clapperboard is a shot-by-shot review and editing board for DeepSeek Harness on macOS. Study a local clip, try three openings using your own stills, then compare versions and leave frame-specific notes. The silent example above uses text-weighted timing, not speech alignment. Each version is rendered independently. Model generation is optional; third-party services may receive content and charge for use.

The optional spoken workflow uses on-device MLX Whisper to locate one phrase per shot, synchronize a cutaway, a caption accent and an audio cue, and reuse unchanged shots. See [the reproducible example](examples/radio). Download the **DSH ZIP** from [Releases](https://github.com/balue8246-maker/dsh-clapperboard/releases/tag/v0.4.3), drop it into DSH, ask to install or upgrade, and review its plan. For the package manager, use the prebuilt `.tgz` from the same release. The npm publication guard (`private: true`) does not prevent local installs. For development:

```sh
node dev/build-client.mjs --check
node --test test/*.test.js
# With Popost 4.6.31, Chrome, FFmpeg and the example dependencies installed:
python3 examples/whale/draw.py
node examples/whale/replay.mjs
```

## License & credits

Clapperboard’s original code and example artwork: [MIT](LICENSE). See [NOTICE](NOTICE) for credits. [Hypit](https://github.com/hypit-ai/hypit) inspired the word-cue and reusable edit ideas. This implementation does not use Hypit or read SVML.

[Popost 4.6.31](https://unpkg.com/popost@4.6.31/LICENSE) © 2026 CLIPCAT AI LTD is a separate npm dependency, **not distributed inside our archives**. Its additional terms apply independently of MIT. External hosting (even free) and commercial distribution of Popost or derivatives require separate written permission. Check rights to your inputs and any model or service terms separately.
