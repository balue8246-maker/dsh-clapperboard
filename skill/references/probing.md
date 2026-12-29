# 用小样确定创作方向

只为改动成本高、尚未明确的决定准备备选；信息足够就直接出粗剪。第一版前最多比较两轮。

## 什么时候用哪一个

| 他给的东西 | 用什么 | 产出 |
|---|---|---|
| 一段视频，说「像这个」 | `skill/scripts/refcards.py` | 节奏 / 色调 / 镜头怎么动 / 构图 四张卡 |
| 只说了一句话，气质说不清 | `skill/scripts/lookwall.py` | 同一个画面、几种离得很远的样子 |
| 点了某一张之后 | `lookwall.py --round near --pick <id>` | 在选中的样子附近，每个只变一个方向 |
| 他点两张说「介于之间」 | `lookwall.py --between <id1> <id2>` | 两种之间的两三步 |

```bash
# 参考片拆卡
uv run --script skill/scripts/refcards.py --video <本地视频> --out-dir <目录> --shot <当前片镜头号>

# 一句话的墙
uv run --script skill/scripts/lookwall.py --scene "<一个具体画面，一句话>" --round far --n 6 --out-dir <目录>
uv run --script skill/scripts/lookwall.py --scene "<同一句话>" --round near --pick flat_toon --n 4 --out-dir <目录>
uv run --script skill/scripts/lookwall.py --scene "<同一句话>" --between photo watercolor --steps 3 --out-dir <目录>
```

`refcards.py` 输出 `refcards.json`（四张卡的名字、那句大白话、图、精确数）和 `samples_input.json`；`cards_sheet.jpg` 是四张卡拼的总图。`lookwall.py` 输出 `<round>_jobs.json`（可直接交给 `gen.py`：每个任务 `kind: img.gen`，提示词 = 画面那句逐字相同 + 样子那句）和 `<round>_manifest.json`（每个任务给人看的 2–4 字名字、给导演的说明「变的是哪一样」）。`lookwall.py` 不发任何生成请求。

## 递卡之前先自己看一遍

四张卡递出去之前，导演要自己逐张点开原尺寸的图看一遍：画面正在转场、叠化、闪白、有东西飞进飞出，或本身有穿帮、坏帧的，先换掉再递。`refcards.json` 里每张图在 `image_meta` 记了 `unstable: true` 的（整镜都在动，只取到帧间差最小的那一帧），必须逐张看过、确认画面干净；别只看那句大白话就把卡发出去。

## 拿到结果怎么交给小样墙

- **参考片四张卡**：打开 `samples_input.json`，把 `shot`（以及需要时 `version`）填成当前片的镜头号／版本（或者跑 `refcards.py` 时直接带 `--shot`）。`items` 已经是四项：`label` 是卡名，`image` 是 `card_<id>.jpg`（卡自己拼好的图，含名字和那句大白话）。原样交给 `clapperboard_samples` 即可；四张卡最多四张，正好在 2–6 项内。
- **几种样子**：用 `gen.py` 点名跑 `far` 的每个任务（先 `--dry-run`，不要一次跑完整个 jobs 文件），比如 `gen.py <proj> <out-dir>/far_jobs.json far-01-photo`。图回来后，按 `far_manifest.json` 里每个任务的 `name` 当 `label`、图片绝对路径当 `image`，组成 `clapperboard_samples {shot, version?, kind: "画风", items: [...], say: "看看哪种感觉对"}`（2–6 项）。把 `--scene` 用同一句，别自己改写。负责人点了一张，板子会记下 `picked` 并生成批注，批注里带「照这个来：<label>」；他从批注或会话里回来的样子 id 就对应该任务的 `look_id`。点两张就是「介于之间」。
- 小样墙不是发文字，也不要把没生成出来的提示词当小样交；每一项必须有媒体文件。

## 他点了之后怎么用

- **参考片四张卡**：他点的卡（或圈出的那句「像这一点」）决定后面每一镜和剪辑。
  - 节奏卡：`n_shots`、`median_s`、`min_s`/`max_s`、`fast_sections`/`slow_sections` 直接进剪辑表和分镜刀长——比如中位 2.9 秒就不要按半秒一刀铺；有快段就照 `fast_sections` 的时间比例排密切，有慢段就留长镜。
  - 色调卡：`main_colors`（Lab/hex/share）、`lightness`、`saturation`、`warm_cool` 写进 `FORM.md` 和 `form_check.py` 的数值范围；整片过同一块底片（`print.py`），不单镜各自调色。
  - 镜头怎么动卡：`classes` 每类占比（`share`/`time_share`）和 `representative` 的时间位置，转成每一镜剪辑表的 `motion` 和生成提示词里的机位句（哪些镜几乎不动、哪些推近/拉远、哪些横移、哪些手持）；占比是约束，不是形容词。
  - 构图卡：`center` 的均值/分位、`size` 占比、`whitespace.side` 和四边分数，写进形式锁（比如主体中心落在中线 ±8%，大小占比 P25–P75）和每镜取景的安全区；热力图 `comp_heatmap.jpg` 给人看，数给检查和提示词用。
  - 一句话：把卡里的数抄进 `FORM.md` / `form_check.py`，不要只写「参考片很稳」。
- **参考片迁移约束（`transfer`）**：提交拆参考计划时写清「保留什么（`keep`）」「改掉什么（`change`）」「这样改带来什么感受（`why`）」，例如保留庄园气派、把冷脸改成自然笑容；之后开工读 `clapperboard_film` 会自动继承这三行约束，不必每轮重读整片参考。
- **选中的样子**：把 `look_id` 对应的 `prompt`（那张图实际用的样子那句）定为整片的**画风句**，后面每一镜的图像/视频提示词都逐字带上同一句，不每镜另编形容词；偏好的方向（比如「线更粗」「暖一点」）就是 near 那一步的增量，写进画风句或单列一句，其余保持不动。`--between` 选出的中间步也照同样方式固化；没被选中的样子丢掉，不要混进成片。选中的 `name` 和样子句子写进 `FORM.md`，方便后面每一版核对。
- 他挑过什么、圈了哪一句，记到本片 `LOG.md` / `FORM.md`；下次同类探问先看他以前挑过的。

## 两条规矩

1. **一次只变一样。** 同一轮几张参考之间，只有要探的那一样不同：`lookwall far` 只是样子不同、画面句子逐字相同；`near` 每个任务只沿一个方向（线条粗细 / 冷暖 / 平立 / 颗粒 / 鲜艳 / 细节 / 真实感）挪一步；`refcards` 四张卡分别看节奏、色调、机位走法、构图，不混成一张「综合参考」。混着变，他点了你也判不出他在乎哪一样。
2. **只为可逆的创作选择设置默认项。** 在 `delivery_note.json` 或 `LOG.md` 记下暂用的方案，用户可以再改。未回复不等于同意付费、外发素材、发布或定稿。
