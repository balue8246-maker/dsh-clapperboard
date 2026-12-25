# cut.json 剪辑表（旧路；assemble.py 读）

相对路径一律按 cut.json 所在目录解析。按版本另存（`cuts/cut_v01.json`、`cut_v02.json`…），复制上一版再改。
示例和项目模板：`../templates/cut.json`。正式路是 record（`record.json` / 项目目录，`record.py timeline` 写镜头表）；这份旧剪辑表仍可 `assemble.py cut.json -o out.mov` 合成。

## 顶层

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `fps` | 数 | 24 | 成片帧率。所有来源按时间取最近帧规整到这个 CFR（变帧率源也对） |
| `size` | `[宽, 高]` | `[1920,1080]` | 成片尺寸；两个正整数，且偶数（`validate` 查） |
| `kind` | `promo`\|`ui`\|`story` | promo | 片子种类，**`check.py` 读**（`assemble.py` 不读）：`promo` 快剪宣传片（原节奏门）；`ui` 界面产品片，另一套门，见 `../references/ui-film.md`；`story` 讲故事的片子（信、故事、访谈、音乐片、长镜头），不判刀长和单镜上限，画面有没有在动、闪切、孤立帧、响度照判。和每镜的 `kind`（来源类别）不是一回事 |
| `black` | 对象 | 无 | 开头结尾有意留黑，**`check.py` 读**（`assemble.py` 不读）：`{"head": {"frames": 48, "sound": true}, "tail": {"frames": 36, "sound": false}}`，只写需要的那一头。`frames` 是黑几帧，超过才 FAIL；`sound` 是黑场里有没有声音，和量到的不一样也 FAIL。不写的那头上限照旧 12 帧 |
| `print` | 对象 | 见下 | 统一底片，整片一套 |
| `lens` | 对象 | 关 | 全片镜头效果，叠完 layer、过底片之前加（`assemble.py` 读）：`vignette` 0..1，默认 0，亮度 ×(1−v·r^2.4)（r：中心 0 → 角 1，角上 ×(1−v)）；`ca` ≥0，默认 0，横向色差——R 向外、B 向内绕中心缩放，中心 0、角上各错开约 ca 像素。不合法 `validate` 报错 |
| `shots` | 列表 | 必填 | 非空；按顺序硬切（单帧切，没有转场） |
| `audio` | 对象 | 无 | `src` 音频文件（存在性 `validate` 查）；`offset` 秒（默认 0；正=晚进，负=从音频这一秒开始）；自动补静音/截到画面长度 |
| 其他（`version` 等） | | | 忽略；`print` 里不认识的键也忽略 |

`print`（`print.Look.from_dict`，不写也有下面这套默认）：`grade`（true，Lab 高光肩 L>0.8 后 tanh 压 + 色度 tanh 软截断 Cm=86，照搬 zahT3/china）、`soften`（0.4，grade 里的轻柔化比例：`(1-s)·out + s·blur(σ=.85)`，0 关；`grade=false` 时连同 grade 一起不做）、`grain`（0.035，中间调颗粒标准差，0 关）、`grain_seed`（7，全片种子；每镜实际种子 = `shot_seed(grain_seed, 镜头 id)`，所以镜头挪位置不改这一镜的颗粒；镜头没 id 时用 7）、`lut`（可选，只支持 3D `.cube` 的 `LUT_3D_SIZE`；相对路径按剪辑表目录；顺序 grade → LUT → 颗粒）。

## shot

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `id` | 文本 | 不写 = `null` | `validate` 查重；缺省时只在报错/`check.py` 里叫 `#序号`，`assemble.py` 把 `s.get("id")` 原样抄进 timeline（不写就是 `null`）。timeline、`seams.py` 用它；`deliver.py --cut` 的镜头号校验和 `host/publish.js` 读 `texts` 也按 id 对齐，要交板子就写 |
| `src` | 路径 | 必填 | 视频 / 图片 / png 序列目录；`validate` 要求存在 |
| `kind` | `gen-video`\|`gen-still`\|`code`\|`blender`\|`live` | 不写可 | 来源类别，`validate` 认这 5 个；抄进 timeline，不决定怎么处理（按 src 文件类型自动判断） |
| `in` | 整数 | 0 | 从 src（按项目 fps 规整后）的第几帧开始；`halfcut.py` / `voice.py` 也读。取帧区间 `[in, in+span)` 越界渲染时报错（不夹取、不补尾） |
| `frames` | 整数 | 必填 | 镜头长度（成片帧数），≥1 |
| `motion` | `model`\|`info`\|`product`\|`plate` | 必填 | 这一镜的动作是谁给的：`model` 视频模型演的（人、手、环境、有视差的运镜）；`info` 画面里的信息在变（打字、数字、卡片、线）；`product` 是 `product_shot.py` 拍的产品镜头，只有镜头在走也成立，长短不限，要配 `kind: blender` 和视频 `src`；`plate` 静图只靠运镜。`plate`（以及不叠层的单张图）>24 帧 = 动态 PPT，`validate` 报错；抄进 timeline |
| `ui` | 布尔 | false | 这一镜是不是界面镜头（录下来的真实界面操作）。界面产品片的界面镜写 true；模型镜、实拍镜、纯字卡不写。**只有 `check.py` 读**（`assemble.py` 不读）：只对 true 的镜用局部变化面积量「不动」；读不到剪辑表时按 false |
| `caption` | 文本 | 无 | 板子上这一镜的名字（胶片格下面显示的那句）：观众看到或听到的那句话，说人话，`validate` 要求 strip 后 ≤20 字（`deliver.py` 同限）。不画在画面上；画面字幕另写（界面片模板用 `title` / `sub`，见 `../templates/FORM-ui.md`）。cut 路 `assemble.py` 把 `caption.strip()` 抄进 timeline 每镜 `caption`；record 路的 `caption` 来自 `shots.<id>.caption`（`record.py:timeline_data`），不从 cut 读 |
| `picture` | 图片路径 | 无 | 这一镜是照哪张图拍的（分镜图、首帧图）。**`assemble.py` 完全不读**；由 `host/layers.js` 读，交片时把图存进板子，跟着这一版走。`src` 直接是 `gen/` 里的原件就不用写，它从 `calls.jsonl` 自己认；剪过、合成过的才写。`clay_shot.py` 会自己写上。换了图记得改 |
| `texts` | 列表 | 无 | 程序画上去的字，面板上可以点着改。**`assemble.py` 完全不读**（不校验、不写 timeline）；由 `host/publish.js:normalizeTexts` 读 `deliver.py --cut` 带的 cut 并校验：一镜最多 12 项，`[{text, box:[x,y,w,h], in?, out?}]`；`text` strip 后 1–200 字；`box` 四个有限数、各 0..1（左上角和宽高占画面比例）；`in`/`out` 是**镜内帧**整数，默认 `in=0`、`out=这一镜帧数`，要求 `0 ≤ in < out ≤ 这一镜帧数`（`out` 不含，板子按 `start+in ≤ 帧 < start+out` 显示）。只登记程序画、导演能照原样改的字，模型画面里长出来的字不登记。cut 里这一镜没写 `id` 时 publish 读不到它的 texts |
| `speed` | 数 | 1.0 | 必须 >0（`validate` 拒 ≤0）。>1 快放、<1 慢放：span = max(1, round(frames×speed))，第 j 帧取源 `in + floor(j×span/frames)`（按时间取最近帧，不插帧）。`check.py` 也按 in/frames/speed 估源帧数 |
| `push` | `[a, b]` | `[1,1]` | 第 j 帧以 `a+(b−a)·(j/(frames−1))²` 围绕画面中心放大（ease-in 二次；`frames=1` 时取 a），`validate` 要求两个 ≥1 的数。只给生成视频补一点推，不拿来让静图「动起来」 |
| `fit` | `cover`\|`contain` | cover | 尺寸不同时怎么铺；不合法时 `render_quantized` 报错。layer 不写 `fit` 时跟镜头 |
| `seq_fps` | 数 | =fps | png 序列自身帧率 |
| `layers` | 列表 | 无 | 叠在画面上的层，按顺序合成；见下 |
| `form` | 文本 | 无 | 记录用；`assemble.py` 抄进 timeline 每镜 `form`，不参与渲染 |
| `note` | 文本 | 无 | `assemble.py` 不读、不抄；`host/publish.js` 交片时从 `--cut` 带的 cut 读进板子镜头备注 |
| 其他 | | | 忽略 |

shot 级 `out`、`reverse`：合成代码没有任何地方读（`validate`、`_cut_inputs`、`_stitch_all`、`stage` 都不读），写了被忽略、不参与渲染；镜头长度只写 `frames`。

### layer

`assemble.py` 用 `stage.build_legacy_layers` 读；`src`、`track` 相对剪辑表目录。

- `src`：必填，RGBA png 序列目录 / 带 alpha 的 mov（ProRes 4444、qtrle、png）/ png。
- `blend`：`over`\|`screen`\|`add`，默认 over；`opacity`：0..1，默认 1；`seq_fps`：默认 = fps；`fit`：默认跟镜头；`push`：true 时跟镜头一起缓推；`track`：可选 json 路径，每帧 `[dx, dy]` 像素位移（成片尺寸下），也接受 `{"track": [...]}` 或 `{"offsets": [...]}`；层按第 j 帧位移平移、跟着底下的生成视频走；比镜头短时停在最后一个位移。
- 取帧两条路，先看 `out` 和 `len` 是不是**都**写了：
  - 都写：直接给源区间 `[in, out)` 和铺成帧数 `len`（第 j 帧取 `in+floor(j×(out−in)/len)`，只用前 `frames` 帧）；`speed` 不参与、也不查 >0（写负数也忽略）。`len` 必须 ≥ 镜头 `frames`，不够 `render_quantized` 报错。
  - 否则：按 `in`（默认 0）+ `speed`（默认 1.0）走，取源区间 `[in, in+max(1,round(frames×speed)))`；`speed` ≤0 时 `build_legacy_layers` 抛 `CtvError`（`validate` 不查 layer speed）。只写 `out` 或只写 `len` 都等于没写，走这条。
- `validate` 只查 layer 的 `src` 存在、`blend`、`opacity`、`track` 存在；`in`/`speed`/`out`/`len` 到构建/渲染时才查。`check.py` 的源帧数核对只认 layer 的 `in`+`speed`，不认 `out`/`len`，用 out+len 的层它的估算可能不准。

## 输出

- 成片：`.mov` = ProRes 422 HQ（中间件，默认），`.mp4` = libx264 crf 14 bt709。
- `timeline.json`（默认与成片同目录，`--timeline` 可改）两条合成路字段不同：
  - 旧 cut 路（`assemble.py cut.json`）：顶层 `fps`、`size`、`frames`、`duration`、`output`、`cut`（这份剪辑表的绝对路径）、`print`（原样抄的 `print` 对象）、`shots`；每镜 `id`、`kind`、`form`、`motion`、`src`、`start`、`end`、`frames`、`start_s`、`end_s`、`caption`（`end` 不含；`id` 不写就是 `null`）。
  - record 路（`assemble.py <项目目录|record.json>`，`record.py:timeline_data` 生成）：顶层 `fps`、`size`、`frames`、`duration`、`print`、`shots`；每镜同上，但**没有 `output`、没有 `cut`**；`caption` 来自 `shots.<id>.caption`。两条路的 timeline 都没有 `texts`。
- 交片：`deliver.py --cut` 才把这份剪辑表交给板子（板子读每镜 `texts` 和 `note`）。旧 cut 路 timeline 带 `cut`，不写 `--cut` 时 deliver 顺着它找；record 路 timeline 没有 `cut`，要带字就得显式 `--cut cuts/cut_vNN.json`（`--cut` 还要求 cut 镜头号与 timeline 对得上，cut 里要写 `id`）。
- `check.py`：用 `--cut` 或 timeline 的 `cut` 字段回读剪辑表，读顶层 `kind`/`black`/`fps` 和各镜 `ui`、`id`、`in`、`frames`、`speed`、`src`、`seq_fps`、`layers`（layer 的 `src`/`in`/`speed`/`seq_fps`），核对源在不在、帧数够不够、和 timeline 是否同一版。record 路 timeline 没有 `cut`，要显式 `check.py --cut` 才读得到 `kind=ui`、每镜 `ui` 和源核对（不传就按 `promo`，`story` 和 `black` 也读不到）。剪辑表搬走或改名后用 `--cut` 指给它。
- `--sheet`：每镜中间帧（第 `frames//2` 帧）接触表。

## 底片缓存与发布前复核（旧 cut 路）

- **底片缓存**：`assemble.py cut.json` 把每镜过完底片的 8 位帧（FFV1 无损）缓存在 `<剪辑表目录>/edit/print/cuts/<键>/`（剪辑表在 `cuts/` 里时项目根是它的上一级，即项目根的 `edit/print/cuts/`）。`--no-print-cache` 不读不写，每镜重过底片。键含这一镜的合成输入指纹（源字节、取帧区间、`fit`/`push`/layers/`print`/`lens`/画幅/镜头 id、解码器版本）、算法源码与数值库/机器。命中时读回帧并重算这一镜的成片哈希，对不上就作废、重来（重试时完全不读缓存）。每次合成后只留这次用到的缓存；缓存写失败或盘空间不够只影响速度，不影响成片，空间不够时本轮停止写缓存。record 路的缓存是 `edit/print/<键>/`，两路分开、互不清。
- **只缓存可确认自含的源（间接源不缓存）**：静图、png 序列、以及后缀和容器都在白名单里的视频（mov/mp4/matroska/webm/avi/mpegts）才进缓存；HLS 清单/播放列表（如 `.m3u8`，或后缀叫 `.mp4` 但容器不是白名单）这类指向外部文件的间接源、未知容器，以及 `src`/layer 里用了这类源的镜头，每次都重新取源合成（`reused` 不计它）；取不到解码器版本（ffmpeg `-version` 失败）时整片不缓存。
- **发布前复核源**：合成开始时记下剪辑表、各镜 `src`（png 序列按实际用到的帧）、layer 的 `src`/`track`、`print.lut`、`audio.src` 的指纹（大小/inode/mtime/sha256 + 序列文件清单）。成片发布前再核一遍：期间任何源变了，作废这次临时输出、重新取源合成（最多 3 次）；仍变就报错、不发布，上一版成片与旁路原样保留。成片、`timeline.json`、`--sheet` 等先写临时文件，全部成功后再替换；中途失败回滚旁路。
- `--timing-out t.json`：旧 cut 路也支持，写分段计时（准备/读素材/过底片/编码…）。
