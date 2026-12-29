[![Clapperboard · 业余导演工作台，点击进入放映室](https://balue8246-maker.github.io/dsh-clapperboard/showcase/banner.gif)](https://balue8246-maker.github.io/dsh-clapperboard/)

<p align="center"><strong>说不清的画面，指给 AI 看。</strong></p>

四张图摆在面前，你一眼就知道「对，就是第二张」。可要是面前只有一个输入框，你会怎么写，才能让 AI 画出那张图？

**Clapperboard 是给拍片爱好者做的 [DeepSeek Harness](https://www.deepseek.com/harness/) 插件。** 专业视频软件帮会拍的人拍得更快，Clapperboard 帮有想法的人先把想法说清楚。你挑一张、圈一处、拖一下，它就把你的意思连同那一镜交给 AI 导演。

<p align="center"><a href="https://balue8246-maker.github.io/dsh-clapperboard/"><strong>▶ 看 43 秒介绍片</strong></a>　 ·　 <a href="https://github.com/balue8246-maker/dsh-clapperboard/releases/latest">下载 Mac 版</a>　 ·　 <a href="docs/INSTALL.md">安装说明</a>　 ·　 <a href="#english">English</a></p>

## 有想法就够了

### 1. 喜欢哪条片，就从它学起

把视频丢进框里，点「看它怎么拍的」。它会拆成一段一段，讲清每段是怎么拍的，你再换成自己的内容。

<img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/learn.gif" alt="操作实录，把一条视频丢进输入框，点「看它怎么拍的」，几秒后列出每一段的拍法">

### 2. 叫不出画风，就挑一张

同一个镜头摆出几种小样，点一下就能放大看。「第二张有点淡，第三张又太黄了」，那就两张都选上，让导演拍个中间的。

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#style"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/pick.gif" alt="操作实录，点中一个镜头，从墨绘、铅笔、旧照、浓彩四张小样里挑中铅笔"></a>

### 3. 圈哪里，只改哪里

暂停，圈住桌上的信，说「这封信再亮一点」。哪一版、哪一秒、画面的哪一处，它都替你记着。

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#note"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/point.gif" alt="操作实录，在画面上圈住桌上的信，写下「这封信再亮一点」，发给导演"></a>

改的时候只动你圈的那一处。下面左边是原来的，右边圈住帽子说了句「换成墨绿色」，人在动，别处没变。

<img width="800" src="https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.8.0-pre.1/only.gif" alt="同一个镜头的前后对比，左边红帽子，右边墨绿帽子，人物动作和背景一样">

<sub>只改一处要配能改视频的模型，现在接好的是 HappyWan（Mopass 或阿里百炼直连）和 BACH，这一镜会整段发给它，可能产生费用。动画镜头试过，实拍还没试。</sub>

### 4. 顺序、长短、机位，用手拖

拖动胶片换顺序，拉住边缘改长短，转一转画面换个角度。不用学剪辑软件，拖完发给导演，它照着你的样子拍。

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#edit"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/cut.gif" alt="操作实录，拖动胶片换镜头顺序，再拉边缘改长短"></a>

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#camera"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/angle.gif" alt="操作实录，转动画面，给这一镜换个角度"></a>

### 5. 人站哪儿、东西放哪儿，掀开画面直接摆

台灯挡住了人？点「白模」，画面像盖布一样掀开，底下是同一个镜头的灰色模型。按住台灯拖到右边，发给导演，它只重拍这一镜。

<img width="800" src="https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.8.0-pre.1/clay.gif" alt="点「白模」，画面掀开露出灰色模型，把挡住人的台灯从左边拖到右边，重拍后台灯真的在右边，人露出来了">

人也一样。按住她的手往上抬，拍回来她就真的抬起了手。人、头、手、桌上的东西都能拖，拖空的地方是转镜头。

<img width="800" src="https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.8.0-pre.1/hand.gif" alt="点「白模」，按住灰色小人的右手往上抬，重拍后画面里的女孩抬起了手">

开拍前也可以先出「机位 + 顶拍」双视角白模，零费用先查前景挡不挡脸、人和东西离多远，再动真格。你摆过的位置，以后的版本不会悄悄改掉。

<sub>拍回来的画面是真的，拖动照当时的摆法重录，中间二十多分钟的等待剪掉了。重拍是整镜重出，光线、衣服和门这些细节可能和上一版有出入。照白模重拍要配 Mopass 上的 HappyWan，可能产生费用。旧片没有白模，点一下可以让导演补搭。</sub>

### 6. 拍产品，瓶子和标签不走样

视频模型拍产品，标签上的字容易变形。打开「产品镜头不走样」，把尺寸和标签图交给导演，它用 Blender 照尺寸搭出瓶子、罐子或盒子，再把你的标签原图贴上去。镜头怎么转，字还是那些字。

<img width="800" src="https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.8.0-pre.1/product.gif" alt="圆瓶、方瓶、易拉罐和纸盒四个示例产品，镜头慢慢绕着转，标签上的字一直清楚不变">

<sub>在「模型」→「高阶功能」里打开，要下载 Blender，约 360 兆，自动安装只支持 M 芯片的 Mac。画面在你自己的电脑上做，不用视频模型。适合整镜只拍产品的特写，玻璃看着偏塑料，先看一张图再定。图里的产品是虚构的。</sub>

### 7. 字不对，点上去就改

字和界面由代码来画，人和景交给视频模型。所以改几个字，不用重新生成画面。

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#words"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/words.gif" alt="操作实录，点中画面上的字幕，直接改成新的一句"></a>

### 8. 对话里聊的，板子上改的，是同一部片

让 AI 把故事拆成几张卡，你拖一下顺序，它接着你排的往下拍。想说就去对话里说，想指就回板子上指，随时换手。

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#story"><img width="800" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/story.gif" alt="操作实录，拖动故事卡重新排开场，再发给右边对话里的导演"></a>

### 9. 最多花多少，你先说

给片子设个上限，做到一半也能改。每批视频提交前先算总价，放不下就一条都不拍，停下来问你：用拍好的做完，还是加钱接着拍。加了钱，导演自己接着干。

<img width="800" src="https://github.com/balue8246-maker/dsh-clapperboard/releases/download/v0.8.0-pre.1/budget.png" alt="片名旁显示花了 68，上限 100。下一批约 48，上限只剩 32，板子给出两个选择：用拍好的做完，或者加到 150 接着拍">

它也会帮你省。我们复盘四部旧片，浪费的秒数里有七成是拍了又剪掉的：常用的模型一条最少买 4 秒，成片平均只用上 2 秒。所以现在：

- **用几秒，买几秒。** 每个镜头先想好成片里用几秒，买长了就提醒缩短。
- **短镜头换个模型。** 3 秒以内的，建议换成 2 秒就能起拍的模型。
- **几镜合成一条。** 同一个地方的几个短镜头，一次连着拍完再剪开。
- **开拍前先过静图、锁人锁物。** 关键画面先出一张图确认第一眼看得到主角和商品，定稿卡锁住人、场地和物品，换了哪一样只重做受影响的镜头。
- **不原样重抽。** 同一镜拍了三条还不行，先换拍法再拍。
- **断线不重付。** 已经提交、还没取回的接着等，不重新下单。

<sub>图里的金额是演示数字。金额按官方价估算，和账单会有出入；出图、配乐、海螺视频、BACH（官方按美元计费）和导演自己用的对话模型还没算进上限。拿旧片估算，短镜头换模型能省约一半，几镜合一条能省约两成，两样不能相加，都还没在新片里实测。</sub>

插件免费开源，片子存在你自己的 Mac 上，模型用你自己的账号。

## 放映室

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#rig"><img width="49%" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/rig.gif" alt="播放 The Rig 片段，探险家在竹筒里找到绳子"></a> <a href="https://balue8246-maker.github.io/dsh-clapperboard/#listen"><img width="49%" src="https://balue8246-maker.github.io/dsh-clapperboard/showcase/listen.gif" alt="播放 120% Listening 片段，一盏盏青色的灯在人群中亮起"></a>

[**▶ The Rig**](https://balue8246-maker.github.io/dsh-clapperboard/#rig)　深夜的书桌上，镜头钻进一个圆孔，另一头竟是整座森林。等探险家拉出绳子，镜头才慢慢揭开手机有多大。

[**▶ 120% Listening**](https://balue8246-maker.github.io/dsh-clapperboard/#listen)　怎样拍出「被听见」的感觉？把每个人的声音画成一盏灯，再让光从一个人传到另一个人。

这两部片都在 Clapperboard 里回看过。上面那四张小样，试的就是《120% Listening》里人群亮灯的这一镜。

<details>
<summary>还能做什么？</summary>

- **「想换个视频模型试试。」** 在左下角「模型」→「视频模型」里随时切换服务商和型号（支持 Seedance 2.0 / 2.5 / 2.6、HappyWan、BACH 1.0 Pro / Ads / Film、MiniMax H3，也可以直接手填新发布的型号名），改完立刻对新镜头生效。
- **「哪一版更好？」** 新版回来，点「和上一版比」，两版放在一起看，选中的设为定稿。
- **「说到这个词，才让观众看清信封。」** 选一句口播里只出现一次的词，让特写、字幕和提示音跟着它走。换了录音，可以按新语速重新对齐。
- **「片尾别拖。」** 每部片都要守的要求写进「口味」，导演开工前先读。

</details>

## 让三位 AI 导演各拍一支 Clapperboard 介绍片

<a href="https://balue8246-maker.github.io/dsh-clapperboard/#opus"><img width="32%" src="https://balue8246-maker.github.io/dsh-clapperboard/opus.jpg" alt="Opus · 说不清的画面，指给 AI 看"></a> <a href="https://balue8246-maker.github.io/dsh-clapperboard/#ds"><img width="32%" src="https://balue8246-maker.github.io/dsh-clapperboard/ds.jpg" alt="DS · 桌上的故事卡"></a> <a href="https://balue8246-maker.github.io/dsh-clapperboard/#kimi"><img width="32%" src="https://balue8246-maker.github.io/dsh-clapperboard/kimi.jpg" alt="Kimi · 这一镜，再来一次"></a>

[Opus · 说不清的画面，指给 AI 看](https://balue8246-maker.github.io/dsh-clapperboard/#opus)　 ·　 [DS · 桌上的故事卡](https://balue8246-maker.github.io/dsh-clapperboard/#ds)　 ·　 [Kimi · 这一镜，再来一次](https://balue8246-maker.github.io/dsh-clapperboard/#kimi)

## 在 Mac 上拍第一版

1. 先在 DeepSeek Harness 里选好能对话的模型。从[发布页](https://github.com/balue8246-maker/dsh-clapperboard/releases)下载 **Clapperboard-0.8.0-pre.1-DSH.zip**，整包拖进去，说「帮我安装」。已有旧版先保存草稿、备份工作区，再说「帮我升级」。核对来源和安装计划后确认。
2. 在左栏打开 **Clapperboard → 新片**，起个名字，按回车。说一句想拍什么，或者选 **学一条视频的拍法**、**从几版里挑着拼**、**一张图做短片**。
3. 先把你想好的那一点告诉导演。比如「桌上有一封明天寄来的信。我想让观众比她先看到，给我看两种开场。」

[安装、依赖与升级](docs/INSTALL.md) · [本地无声试拍工程](examples/whale) · [口播对齐工程](examples/radio) · [版本记录](https://github.com/balue8246-maker/dsh-clapperboard/releases)

<details>
<summary>本地制作、隐私和费用</summary>

本地试拍无需生成密钥。无声图版需要 Chrome、FFmpeg 和 Node.js 22+。跟口播拍还需要 Apple Silicon、本机 MLX Whisper 权重、uv 和 Python 依赖。每镜可选一个短语，识别不清或多次出现时需要重选。字幕用你输入的原文。

工程和批注保存在运行 DSH 的 Mac 的数据目录和 `~/Clapperboard/`。有声工程还保存素材、识别结果和镜头缓存，卸载插件不会自动清除。最近两条参考片在内存里最多保留 10 分钟，过期后可看取样，重新导入才能再听原声。

初装需要联网下载依赖，首次「换个角度」可能下载深度模型。插件不会自动下载 Whisper 权重。把内容发给导演会交给所选对话模型。生成素材、通过 TikHub 读取支持的公开链接可能将相应内容发送给服务商并计费。仅使用有权使用的素材。密钥只在设置中填写。

</details>

## English

**When you can picture the shot but can’t put it into words, show the AI what you mean.**

Put four sketches in front of you and you can pick the second one in a heartbeat. What would you type into an empty prompt box to get that sketch in the first place?

Clapperboard is a DeepSeek Harness plugin for people who make films for fun on a Mac. Professional tools help people who already know how to shoot go faster. Clapperboard helps people with an idea get it across.

- **Start from a film you like.** Drop in a clip and see how each part was shot, then make it yours.
- **Can’t name the look? Pick one.** Choose from samples of the same shot, or pick two to ask for something in between.
- **Circle a spot and only that spot changes.** Say “make the letter a little brighter”. Your AI director knows which frame you mean and where to look. This needs a video editing model. We have tried it on animated shots, not yet on live action.
- **Drag to reorder, trim or move the camera.** No editing software to learn.
- **Lift the picture and move what is in it.** Press “White model” to see the same shot as a grey set—or preview camera and top-down views before shooting to catch foreground blocks for free. Drag the lamp, her hand or the camera, and only that shot is reshot. This needs HappyWan on Mopass and may cost money.
- **Product shots that keep their shape.** Turn on the Blender option and bottles, cans and boxes are built to size with your own label on them, so the words stay put. Rendered on your Mac.
- **Say how much it may spend.** Every batch is priced before it is sent. If it does not fit, nothing is sent and you choose: finish with what you have, or raise the limit. Pre-shoot checks also lock confirmed cast/props, verify hero stills before paying for video, and trim waste such as buying four seconds for a two-second shot.
- **Wrong words? Click and retype.** Code draws the text, so changing a line does not regenerate the picture.
- **Pick your video model.** Switch video services and model IDs directly in Models → Video model (Seedance 2.0 / 2.5 / 2.6, HappyWan via Mopass or Alibaba DashScope, BACH 1.0 Pro / Ads / Film, MiniMax H3, or type any newly released model ID).
- **The chat and the board share one film.** Talk to the agent, point on the board, switch whenever you like.

[Watch the demo](https://balue8246-maker.github.io/dsh-clapperboard/) · [The Rig](https://balue8246-maker.github.io/dsh-clapperboard/#rig) · [120% Listening](https://balue8246-maker.github.io/dsh-clapperboard/#listen) · [Download for Mac](https://github.com/balue8246-maker/dsh-clapperboard/releases/latest)

Drop the DSH ZIP into DeepSeek Harness, ask to install or upgrade, and review its plan. The optional voice workflow uses MLX Whisper on Apple Silicon. External services may receive content and charge for use.

<details>
<summary>Development</summary>

Use the prebuilt `.tgz` for the package manager. The npm publication guard (`private: true`) allows local installs.

```sh
node dev/build-client.mjs --check
node --test test/*.test.js
# With Popost 4.6.31, Chrome, FFmpeg and the example dependencies installed
python3 examples/whale/draw.py
node examples/whale/replay.mjs
```

</details>

## License & credits

Clapperboard’s original code and example artwork: [MIT](LICENSE). See [NOTICE](NOTICE) for credits. [Hypit](https://github.com/hypit-ai/hypit) inspired the word-cue and reusable edit ideas. This implementation does not use Hypit or read SVML.

The three introductory films combine recordings of earlier builds with AI-generated scenes and music. The [animated wordmark](https://balue8246-maker.github.io/dsh-clapperboard/wordmark.gif) appears in the opening banner. The two film excerpts are presented for viewing. No rights to redistribute those films are granted here.

[Popost 4.6.31](https://unpkg.com/popost@4.6.31/LICENSE) © 2026 CLIPCAT AI LTD is a separate npm dependency, **not distributed inside our archives**. Its additional terms apply independently of MIT. External hosting (even free) and commercial distribution of Popost or derivatives require separate written permission. Check rights to your inputs and any model or service terms separately.
