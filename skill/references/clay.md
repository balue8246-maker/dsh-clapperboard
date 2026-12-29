# 他摆好了白模：照着拍，只换这一镜

先读 `clapperboard_notes`（`action=list`），看他停住时的白模图和原话。用他发来的那份，不用旧白模，不改原件。话和白模对不上时以白模为准：站着的人在结尾拖一下，整镜的站位都会换，话里写「从头到尾」。再看前后两镜：他把人挪了，切点两边可能接不上，照他的拍，交片单 `open` 里用白话说一句。下面在片子目录跑，`SK` 是技能目录，`SCENE` 是意见里「他摆好的」那份绝对路径。

## 四步

**① 对照他看的那一版，准备白模和长相参考。** 这步不花钱。

```bash
uv run --script "$SK/scripts/clay_shot.py" plan --cut cuts/cut_v2.json --shot s2 --clay "$SCENE" \
  --look '穿蓝外套的短发客人，站在木门旁，窗外的暖光照在脸上' [--resolution 720p] [--scene 客厅] -o study/clay/door
```

`plan` 会自动填上 `need`（成片用几秒）、`shot` 和 `scene`，并打印含白模参考视频输入秒的估价；需要省一半费用可加 `--resolution 720p`。

看 `study/clay/door/look.jpg`，上排白模，下排原镜。`ref.jpg` 从原镜的 `src` 中间取，不带后叠的层。中间那帧人被挡住，或者脸太小看不清，就换一帧，如 `--ref-frame 12`（镜内从 0 数），挑脸最大、衣服露得最全的。镜头拉得远时，再从原镜裁一张她的近照用 `--ref 图` 加上（可重复），脸和妆才稳。换计划用新目录，任务名跟目录名走，取简短英文名。他亲手摆过的手、脚和头，脚本写成话放进提示词（「第 1.3 秒前后，女孩的右手抬到脸那么高」），`--look` 只写长相、地方、光和门灯这些变化，**别写原来的手势**，写了「右手搭着门把」，手就抬不起来。`--look` 把画面里每样小东西的颜色、材质写明（「琥珀色的香水」，不只写「香水瓶」），漏写的会变样；画面里本来有字的（瓶身、信纸、招牌），把字原样写进去，没写的字会被去掉；原镜里会变、白模没画的也写（「门一开始关着，她推门进来」）；写错、写重也会：对着原镜写，妆淡就写淡，头发直就写直，拿不准的不写。`--look` 只写长相、东西和光，动作交给白模，写进去会和白模打架。原镜里门开没开、东西亮没亮，白模看不出来的也写上。

**② 出这一镜。** 跑 `doctor.py --verbose`，看 `vid.t2v` 下面 `mopass:happywan` 那一行有没有打勾。当前只有 HappyWan（`mopass:happywan`，`providers/dashscope.py`）按这份 `vid.t2v` 任务读 `ref_videos`。脚本已指定它；普通文生视频能用不等于能照白模拍。没有就停，告诉他「现在还不能照白模拍，你摆的位置我留着了」。

```bash
uv run --script "$SK/scripts/gen.py" . study/clay/door/job.json door --dry-run
```

先确认授权、预算和发出去的每张图。只发白模视频、干净的生成底图和提示词。原素材已贴真实界面、客户内容或字时，先找贴之前的底图；找不到就停，不能发成片。确认后去掉 `--dry-run`。不足 4 秒，白模在末尾停住补齐；非整秒也补到下一整秒。超过 45 秒先停。

**③ 对位置，另存。** `EDITED` 是上一步出的那条视频。

```bash
uv run --script "$SK/scripts/clay_shot.py" apply study/clay/door --edited "$EDITED" \
  -o shots/s2_v3.mp4 --cut-out cuts/cut_v3.json
```

只取前面够用的部分。裁黑边，等比铺满。只换这一镜的 `src` 和 `in`。字、叠层、声音、时长照旧。新表和旧表放同一目录，不覆盖旧文件。

**他亲手摆过的头和手，脚本认出人来量过**，写着「到了」「只到一半」「没到」。「没到」就是退出码 3，这条不能用；「只到一半」看 `over.jpg` 定。写着「看不清」「只动了一点」的才靠看图。

先看 `over.jpg`：白模的线压在新画面上，从上到下是开头、中间、结尾，人和东西要落在线里。再看 `sheet.jpg`，上白模，中间原镜，下新画面。白模里没画的也对着原镜看：门开没开、灯亮没亮、手里拿的是什么。他没说要改的变了，算没拍对。脚本只比几处轮廓，认不出是谁；暗处、背景太杂时会说「没法量」，那就靠这两张图判断。退出码 0 不等于能交。逐帧看人、手、朝向、动作早晚、脸和原来那身衣服。原镜另有推近、变速或跟着人走的字，再对合成后的画面。

退出码 3 不能用，不写新素材和新剪辑表。看清差在哪，改具体描述，换计划目录再试。退出码 0 但长相走样了，也可以用掉第二次。**总共最多出两次**。第二次的新镜头和新剪辑表另起名字，如 `s2_v3b.mp4`、`cut_v3b.json`，前一次的留着。还不对就留原片，回 `not_fixed`：「你把客人摆到了门左边，两次拍出来他都站在右边。这一镜我先没换。」不要替他挪白模来迁就拍出来的画面。

**④ 接回整片，核对，交片。**

```bash
mkdir -p study/gates_v3
uv run --script "$SK/scripts/assemble.py" cuts/cut_v3.json -o out/v3.mp4 --timeline out/timeline_v3.json
uv run --script "$SK/scripts/clay_shot.py" check study/clay/door --old out/v2.mp4 --new out/v3.mp4 \
  --timeline out/timeline_v3.json | tee study/gates_v3/clay.txt
```

`check` 比帧数、切点、声音和别的镜头，不替你判断这一镜拍对没有。没过先修。`check`、`motion`、`seams`、`halfcut` 四项照 `SKILL.md` 的表跑，原文放同一目录。报出来的先看上一版有没有，上一版就有的不算这次的错。交片单 `answers[]` 带上这条意见，改成了才写 `fixed` 和 `shots:["s2"]`，如「客人站到了门左边，别的镜头和声音没动」。

```bash
uv run --script "$SK/scripts/deliver.py" out/v3.mp4 --label v3 --base v2 --timeline out/timeline_v3.json \
  --cut cuts/cut_v3.json --clay "s2=$SCENE" --gates study/gates_v3 --note study/note_v3.json -o out/delivery_v3.json
```

用 `clapperboard_publish` 交。`--base` 写最新一版，哪怕他是在更早的版本上摆的。同一镜他发过几次，只照最后发的那份做，更早的一起回 `fixed`。清单写着「不用重拍」的，停下，直接在板子上回他。没变的镜头沿用那版的白模。换过的要一镜一份 `--clay`。

## 东西挪了，别的镜头也有它

意见里列出「还在老地方」的镜头时，这次照样只重出他摆的那一镜，但交片单要让他点一下，别只写「对不上」：`decide[]` 问「台灯挪到右边了，后面三镜里它还在左边，要一起挪吗？」，选项「一起挪」和「就这样」。「一起挪」的图用改好位置的白模出一张（`clay.mjs still`，不花钱），「就这样」用那一镜现在的画面。他点了「一起挪」，再把那几镜白模里的它改到新位置，一镜一镜照上面四步重出。画面里看不见它的镜头不用动，也别问。

## 给一镜搭白模

新片里有人走动、有运镜、几个人要站好位置的镜头，都要有白模。两个人以上要排站位的，**先搭白模，再出视频，交片带上白模**；其余的先出视频，第一版上板后马上补。脸部特写、纯字卡、界面录屏、产品微距不用搭。

**够用就停。** 白模是给他拖的，不是描边：1920 宽的画面上，镜头平均差 25 像素以内、人头和手差 40 像素以内就够。**先交后修**：第一张叠图上人、桌子、镜头大体对上就交，给老片补一镜三五分钟就该交；交完再照叠图修一轮，用同一个版号再交一次，他看着的那份会自己换上。他已经动手摆了，板子就不收，那就别再交，等他发来。背面、花纹、看不清的地方不追。

**三条命令就有八成，镜头动不动都一样，什么都不用先量**，一共半分钟：

```bash
uv run --script "$SK/scripts/clay_cam.py" shots/s2.mp4 --height 0.94 --into study/clay/s2.json -o study/clay/cam
uv run --script "$SK/scripts/clay_people.py" shots/s2.mp4 --into study/clay/s2.json -o study/clay/people
node "$SK/scripts/clay/clay.mjs" over study/clay/s2.json -f 0 --photo shots/s2.mp4 -o study/clay/o0.png
```

1. **`clay_cam.py` 算镜头，搭房间。** `--height` 是桌子离地多高，柜台 0.94，书桌 0.75。它跟住几百个不动的点，算出镜头怎么走，认出桌沿，把地面、桌面、墙、窗框门框搭进 `room`。看 `edges.jpg`，红的是它当桌沿的那条，不是桌沿就换个号，加 `--edge 号` 再跑。看 `grid.jpg`，黄格子贴着桌面就对了，别再动镜头。画面里没有桌子就写 `--height 0`，它搭地面。
   **它说「镜头没动」也不用另想办法**：它照画面里的竖线和桌沿推，墙离多远是猜的，从这个镜头看过去一样压得住，接着跑第 2 步。
2. **`clay_people.py` 认出人，照着摆好。** 每个人站哪、坐还是站、朝哪、手在哪，几个时刻都写进 `people`，还照人的身高校准房间大小。看 `seen.jpg` 认得对不对。第一次用要下载约 71 兆，一两分钟。它没认出来的人，才用 `who` 手工摆。
3. **叠图看开头、中间、结尾。** 先看大的边（桌沿、墙角），再看人和手。然后只补这几样：
   - **名字**：它写的是「左边的人」，改成片子里的叫法，「老板」「客人」。
   - **他会想拖的东西**，三五样就够：手里的碗、桌上的瓶子。桌上的用 `where --z 桌高` 读位置；端在半空的给两头和真实长度 `--long 0.18`；拿在手里的写 `in`，不用量。
   - **房间**：桌子左右太长太短改 `size`，缺的墙补一块，多的竖条删掉。玻璃、窗外、花纹、后厨的锅碗都不搭。
   - **坐还是站**：看不见腿的它照头的高低猜，猜错了改 `hip`（坐椅子约 0.45，坐高凳约 0.7，站直是身高的 0.53）和 `lf`、`rf`。

桌沿方向不对必须改，他照着拍出来整张构图都会变。别的差得多的，先交，再改一次。命令和写法这一页都有，不用读脚本的源码，也不要自己写程序去量像素。

**程序说算不出来时**才手工：
- 它说没找到竖线，用 `--up` 指两根窗框或门框。认不出桌沿（没有桌子、桌沿被挡住），用 `--flat` 圈一块桌面或地面（地面高写 0），`--edge` 写一条边的两头。别的地方在哪用 `--ask` 问，玻璃和反光上问不准。
- **镜头不动、格子又贴不上的**：画面里没有竖线时它当镜头平视，加 `--down 度数`（往下看多少度）；只认出一条桌沿时桌子多深是猜的，加 `--flat` 圈住桌面。这样还不行才用 `aim`，算好镜头再跑 `clay_people.py`。先用 `grid` 给开头和结尾那一帧画上坐标格（看不清就 `--crop` 放大一块，暗的加 `--light 2`），照着数字读六到十个不会动的点（桌角、桌上罐子的底、门框、窗框、墙角、地上的点），别挤在一条线或一个平面上。它说「还不稳」就照它说的补点。只有一两样要写准，用来定大小（桌面高 0.75，柜台高 0.94，门高 2.1）；别的拿不准就写个名字，在 `sizes` 里给个估计，它和镜头一起算出来。报出对不上的点，回去看那个点，别改别的。
- 人没认出来，用 `who`：在 `grid` 上读头顶、下巴和两只手四个点，说清面朝哪，它就给出能贴进 `keys` 的一行。开头、中间、结尾各来一次。别用 `where` 量头，人头常常和镜头一样高，远近会差出几米。

只搭看得见、会用到的。固定的放 `room`，能拖的放 `people`、`things`。会开的门、会转的灯也放 `things`：`at` 写合页的位置，`parts` 从合页往一边摆，几个 key 写不同的 `turn`。

一镜一份，`size`、`fps`、`frames` 照剪辑表。单位米，坐标依次向右、向里、向上，`f` 从 0 数。手脚写成 [往前, 往她左边, 离地]。key 里没写的沿用上一个。例，老板把碗递给坐着的客人，客人放到桌上：

```json
{"v":1,"fps":24,"frames":97,"size":[1920,1080],
 "camera":{"keys":[{"f":0,"at":[0,-4,1.4],"look":[0,1,1],"lens":35}]},
 "room":[{"shape":"box","size":[8,8,0.1],"at":[0,1,-0.05]},{"shape":"box","size":[2.4,0.6,0.06],"at":[0,0.3,0.91],"tone":0.57}],
 "people":{
  "boss":{"name":"老板","height":1.72,"keys":[{"f":0,"at":[-0.8,-0.4],"turn":150,"rh":[0.5,-0.1,1.1]},{"f":60,"rh":[0.1,-0.25,0.9]}]},
  "guest":{"name":"客人","height":1.72,"keys":[{"f":0,"at":[0.2,1],"turn":-20,"hip":0.7,"lh":[0.45,0.1,1.1],"rh":[0.35,-0.15,0.97],"lf":[0.3,0.1,0.3],"rf":[0.3,-0.1,0.3]},{"f":90,"lh":[0.4,0.12,0.98]}]}},
 "things":{"bowl":{"name":"碗","parts":[{"shape":"cyl","r":0.05,"r2":0.09,"h":0.08,"at":[0,0,0.04]}],
  "keys":[{"f":0,"in":"boss.rh"},{"f":36,"in":"boss.rh"},{"f":48,"in":"guest.lh"},{"f":80,"at":[0.15,0.45,0.94]}]}}}
```

`aim` 读的点：

```json
{"size":[1920,1080],"sizes":{"桌长":1.8,"窗框x":1.2,"窗y":3},"marks":[
 {"name":"桌角近左","f":0,"at":[0,0,0.75],"px":[412,803]},
 {"name":"桌角近左","f":96,"at":[0,0,0.75],"px":[298,861]},
 {"name":"桌角近右","f":0,"at":["桌长",0,0.75],"px":[1390,842]},
 {"name":"窗框下角","f":0,"at":["窗框x","窗y",0.9],"px":[1136,455]},
 {"name":"窗框下角","f":96,"at":["窗框x","窗y",0.9],"px":[1060,430]}]}
```

```bash
uv run --script "$SK/scripts/clay_cam.py" shots/s2.mp4 --height 0.94 --edge 3 --into door.json -o study/clay/cam
uv run --script "$SK/scripts/clay_cam.py" shots/s2.mp4 --flat "700,700 1250,800 1700,1020" --edge "600,690 1075,1075" --height 0.94 --into door.json -o study/clay/cam
uv run --script "$SK/scripts/clay_cam.py" study/clay/cam --ask "910,60 1290,560" -f 0
node "$SK/scripts/clay/clay.mjs" grid shots/s2.mp4 -f 96 --crop 900,300,600,340 --light 2 -o study/clay/g96.png
node "$SK/scripts/clay/clay.mjs" aim marks.json --into door.json
node "$SK/scripts/clay/clay.mjs" where door.json -f 0 --px "710,958 270,865" --z 0.75
node "$SK/scripts/clay/clay.mjs" where door.json -f 0 --px "760,520 880,520" --long 0.18
node "$SK/scripts/clay/clay.mjs" who door.json -f 0 --head "1140,215 1140,385" --to "-0.9,0.8" --height 1.75 --lh "1040,520" --rh "980,560,0.94"
node "$SK/scripts/clay/clay.mjs" check door.json
node "$SK/scripts/clay/clay.mjs" render door.json -o door.mp4
node "$SK/scripts/clay/clay.mjs" previs door.json -o study/clay/previs.png --json study/clay/previs.json --suggest
```

新片还没有旧剪辑表，不跑 `plan`。先跑 `previs` 看左侧机位视角、右侧顶拍鸟瞰与挡脸/产品大小提示，零费用把机位挪正（加 `--strict` 在严重遮挡时退出码 3）；确认后再用 `door.mp4` 作 `ref_videos`，干净分镜图作 `refs`。视频定位置、动作和时间，图定长相和光。

## 他摆过的不能丢

他自己在拼接单里剪短的不用管白模，带上 `--cut-id` 就行。被拒收 `clay_lost`，照提示找回哪一镜、哪样东西、哪一刻。以他发来的白模为准，把漏掉的摆法补回来。用 `node "$SK/scripts/clay/clay.mjs" check door.json --his "$SCENE"` 核对。也要保留上一版他摆过且这次没改的地方。画面不符就回第一步；只漏带白模就补 `--clay` 再交。别自己写 `his`，也别去掉 `--base` 或漏回意见。

**只有他明确说不要原来的摆法**，才加 `--clay-drop 's2=照你的意思，客人改站到窗边'`。原因会给他看。旧片只补白模，用原版号、同一条视频，加 `--clay-only --clay 镜号=场景文件`，不用 `--gates` 和 `--timeline`。他要白模的那条意见写进 `--note` 的 `answers`，里面别写别的。
