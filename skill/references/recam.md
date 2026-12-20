# recam：白模换机位，出一张新机位关键帧

板子上点中一镜、拖「换个角度」松手，导演拿到的是一个机位变化
`{"right": …, "up": …, "back": …, "pivot": [u, v]}`。导演用 `depth.py` 算出这一帧的深度图，
用 `recam.py` 把原画面重投影到新机位、出破洞遮罩、灰白模和补全提示词，再用 `gen.py` 的图像参考生成
把重投影图补成一张干净的新机位关键帧。**出来的关键帧先交负责人看，他认了（点「就这样」）再用它当首帧拍视频。**

## 什么时候用

- 负责人说「换个角度」「机位往右一点 / 低一点 / 拉远一点」「把这一镜从侧面拍」。
- 一镜有现成关键帧或成片帧，要一个新机位下的干净画面当新首帧（或当复述给负责人挑）。
- 不用于：同一机位改画风/改光/改动作（走 `gen.py` 的图像参考或重写提示词）；视频中段换机位；没有参考帧的空镜。

## 三步怎么接

**1. `depth.py` — 从画面出深度图**

```bash
uv run --script skill/scripts/depth.py \
  --image shots/t2/keyframe.png \
  --out  study/t2_depth16.png \
  --meta study/t2_depth_meta.json
```

- 模型 Depth Anything V2 Small（Apache-2.0），`onnxruntime` CPU，第一次跑自动把 94 MB 权重下到
  `~/.cache/clapperboard/depth-anything-v2-small-onnx/`（打印下载了什么、多大）。
  加 `--progress-dir <片子的项目目录>`，真要下载时会在下载前、下好、没下成各往 `<目录>/.cb-progress.json`
  写一句白话给板子看（权重已在就不写；不加这个参数也不写）。
- 输出 16 位灰度 PNG，**近处亮（65535）、远处暗（0）**；归一化固定为
  `v = d / (d + 1)`（d 为模型原始相对逆深度，负值截到 0），解码 `d = v / (1 - v)`。
  不是每图 min-max 拉伸，所以同一张图在页面里搭浮雕、在 `recam.py` 里重投影都用同一套数值。
  约定也在 `--meta` 里（`depth_convention`）。

**2. `recam.py` — 按机位变化出重投影图、遮罩、白模、提示词**

```bash
uv run --script skill/scripts/recam.py \
  --image shots/t2/keyframe.png \
  --depth study/t2_depth16.png \
  --camera '{"right":25,"up":0,"back":1,"pivot":[0.57,0.65]}' \
  --out-dir study/t2_right25 \
  --scene "一只折纸帆船停在浅水里，岸边有三块圆石，船帆朝左" \
  --style "淡蓝水彩，纸张纹理可见，远处留白"
```

- `camera` 四个键：`right` 度（正 = 机位绕主体向右）；`up` 度（正 = 机位升高俯拍，负 = 降低仰拍）；
  `back` 距离倍数（1 不变，>1 后退，<1 推近）；`pivot` 绕转点在画面里的位置（0..1，默认 `[0.5,0.5]`，
  深度取该点 9×9 像素中位数）。越界会报错（right ±90、up ±60、back 0.3..3.0）。
- 视场角沿试验假设水平 55°（`HFOV_DEG` 常量，`--hfov` 可改）。机位公式、`Z0=10`、`eps=0.05`
  写在 `recam.py` 顶部 docstring 和 `report.json` 的 `parameters` 里。
- 产物在 `--out-dir`：
  - `reproj.png` 重投影图（破洞留黑）；`mask.png` 破洞为白（补图时看哪里要补）；
  - `white.png` 新机位下的灰白模（给负责人看机位变化，也能直接当参考）；
  - `prompt.txt` 补全提示词（机位写成大白话，如「机位向右绕了约 25 度的新机位」；
    `--scene` 填「场景内容：…」，`--style` 填「画风：…」，没给就省掉那句）；
  - `report.json` 破洞率、pivot 周边方块（主体代理）在新画面里的位置和大小变化、参数和机位位姿。
- `right=0, up=0, back=1` 时重投影等于原图、破洞率 0（单测卡着）。

**3. 用 `gen.py` 的图像参考补全**

在项目 `jobs.json` 里加一个 `img.ref` 任务，参考图顺序**重投影图在前、原画面在后**，提示词直接用 `prompt.txt`：

```json
"t2_right25": {
  "kind": "img.ref",
  "refs": ["study/t2_right25/reproj.png", "shots/t2/keyframe.png"],
  "prompt": "<prompt.txt 全文>",
  "size": "1920x1080"
}
```

```bash
uv run --script skill/scripts/gen.py . jobs.json t2_right25 --dry-run   # 先看路由和请求
uv run --script skill/scripts/gen.py . jobs.json t2_right25
```

`gen.py` 的第一个参数是项目目录，`refs` 里的相对路径从它算起：在项目根目录跑就写 `.`（写成 `shots/t2` 会去找 `shots/t2/study/…`，两张图都找不到）。

这一镜的画面里贴了真界面、真文字或客户内容时，两张参考图都用**贴之前的干净底图**（重投影也从干净底图做）；没有干净底图就停下告诉负责人，不要把贴好的成片帧发给模型。

补全图先交用户确认，再根据选择决定是否以它为首帧制作视频（`vid.i2v`）。

`--dry-run` 报「路由不到」（这台机器没有能带参考图出图的路）时：这一步做不了。把 `reproj.png`
（带破洞的那张）和 `gen.py` 报的那几行交给负责人，说清还差补全这一步，然后停。不要自己排查
登录、换别的出图工具硬做，也不要为此申请更大的权限。

## 建议的可拖范围

一次只调一个轴，从小幅度开始，核对透视、遮挡和 `report.json`，再继续调整。以下是起点，不保证所有场景都能补全：
| 轴 | 建议范围 | 看哪里 |
|---|---|---|
| `right` | −15° .. +15° | 先试 ±5°，检查轮廓和被挡住的边缘 |
| `up` | −5° .. +15° | 注意物体顶面和原先不可见的底面 |
| `back` | 0.8 .. 1.1 | 退远会露出画面边界，推近也可能出现空洞 |

## 它做不到的

- **不能恢复背面。** 单帧深度只有一个视角，补全内容是估计，不是实拍证据。
- **大角度容易失真。** 需要大幅改变透视时，优先换用另一个原始机位或重拍。
- **首帧不能锁住后续视频。** 可用 `camera_lock` 提示模型，仍需逐帧查看 `qc_clip.py` 的结果。

## 跑完看什么

- `report.json` 的 `hole_fraction`：超过 40% 就该跟负责人说一声「这个角度破得比较多，补出来可能和原来不一样」。
- `report.json` 的 `subject.delta`：pivot 那一点在新画面里挪了多少、大小变了多少（右绕/后退都会改变透视），
  和原画面并排看负责人更好认。
- `white.png` 和 `reproj.png` 并排给负责人看，他一眼能看出是不是他要的那个角度。
