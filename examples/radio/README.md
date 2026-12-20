# 听到「尾巴」时，切特写

先按[安装说明](../../docs/INSTALL.md)准备本地识别和渲染环境。用 eSpeak NG 1.52 的普通话语音、支持中文的字体、NumPy、Pillow 和 FFmpeg 生成素材。下列命令从仓库根执行，不请求生成服务。每次验证会在素材目录里创建独立片库。

```sh
python3 examples/radio/generate.py --font '/System/Library/Fonts/PingFang.ttc'
node examples/radio/verify.mjs examples/radio/out
```

如果系统没有这份字体，请把 `--font` 换成本机实际的中文字体路径。生成器会重写 `out/` 中的同名示例输入。想直接试编辑，也可下载发行页的 `voice-project.zip`，解压到新的目录后执行以下命令。

```sh
node skill/scripts/cuecut/run.mjs /path/to/voice-project
```

每次会新建一个 `take-` 开头的目录，里面有每版的 MP4 和带时间点的工程记录。无需进 DSH。`plan.json` 保存镜头顺序、标题、字幕、节拍词及各轨道的素材摘要。`assets/` 中的素材按 SHA-256 命名。`variants` 是多组按 `id` 定位的镜头修改，各自从 A 版派生。把标题换成你自己的文案再运行一次，查看逐镜的 `asrHit` 和 `renderHit`。换成新的口播或画面时可在工作台里选文件，让它写入新的素材和摘要。

参考片的原始切点是 3.50、7.25 秒。试拍用自己的口播决定新镜头长度，字幕和提示音与新录音的节拍词同步。24 fps 帧号从零起算。不同模型、合成器版本可能识别出不同读音和词边界。标注以本机识别结果为准，没有外部人工标注作为标准答案。
