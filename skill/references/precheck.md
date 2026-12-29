# 拍前核对：首帧、资产锁、预演与分步门禁

生成视频之前，把容易返工的三件事在本机核掉：谁在画里（定稿资产锁）、有没有挡脸或太小（白模双视口 + 首帧静图）、每一步是否已确认（分阶段检查点）。本页所有命令都在片子目录跑，零生成费。

## 1. 定稿资产锁（`.cb-locks.json`）

- 他在板子上点「认一认」并**点击发送**后，Host 会把定稿卡写入片目录 `.cb-locks.json`（含 `assets`、`pending_cards`、`confirmed_stills`、`transfer`）。还在草稿里未点发送的卡只进 `pending_cards`，不算批准。
- `clapperboard_cards` 可带 `traits`（2–6 条简短识别特征）与 `private: true`（客户私密图或真实界面，**绝不允许外发**给外部图/视频接口）。
- **分路编译（不混用互斥字段）**：图生视频（`first_frame` / `last_frame`）与多参考（`refs` / `reference_videos`）在各家接口上互斥。走首帧路线时先用定稿资产合成干净首帧，只把首帧送进视频模型；走多参考路线时由 `precheck.py` 校验并补齐非私密定稿图。
- 换了人物、产品或场地定稿卡后，依赖旧定稿卡生成的首帧会自动失效，只拦受影响的镜头，不用全片重做。

```bash
uv run --script "$SK/scripts/precheck.py" check-assets . jobs.json s01 s02
```

## 2. 关键镜头首帧过目（`hero` / `require_first_frame_ok`）

商品首次露出、主角第一次出场、复杂运镜等高代价镜头，先出静图，再本地自检画幅、黑帧、主体大小与明暗对比，确认后登记批准哈希：

```bash
uv run --script "$SK/scripts/precheck.py" inspect plates/s01.png --subject-box 0.35,0.4,0.3,0.3 --aspect 16:9
uv run --script "$SK/scripts/precheck.py" approve-still . plates/s01.png --shot s01 --assets 女主 眼霜 --note "第一眼看清瓶身"
```

在 `jobs.json` 中标 `hero: true`（或 `require_first_frame_ok: true`）的视频任务，未通过首帧批准或改图后哈希变化时，`gen.py` 在占预算前整批拦截。

## 3. 分阶段确认检查点（`.cb-checkpoints.json`）

阶段按 `brief → assets → blocking → keyframe → motion` 串起，支持全片或单镜 `--scope`：

```bash
uv run --script "$SK/scripts/precheck.py" checkpoint . mode step      # 逐项确认；默认 auto
uv run --script "$SK/scripts/precheck.py" checkpoint . record blocking --scope s01 --artifact study/clay/s01.json
uv run --script "$SK/scripts/precheck.py" checkpoint . approve blocking --scope s01
uv run --script "$SK/scripts/precheck.py" checkpoint . next           # 每次只吐一个最靠前的待确认项
```

- `step` 模式下，上游未批准会拦住下游付费视频提交，**不拦免费本地预演与出静图**；上游文件改动会自动把该 `scope` 的下游批准标成过期。
- 无人值守或普通片保持默认 `auto`，只守住隐私红线、过期资产与显式 `hero` 首帧闸。

## 4. 拍前排秒与双视口预演

- `budget.py preflight . jobs.json <任务名…> [--json]`：看每镜「单有效入片秒费用」与参考视频输入费；全片 ≤20 秒且首次一次提交 ≥3 条视频时，优先只拍最贵或最不稳的 1 镜。
- `node "$SK/scripts/clay/clay.mjs" previs scene.json -o study/clay/previs.png --json study/clay/previs.json --suggest`：纯本机输出「机位视角 + 顶拍鸟瞰」拼图，抓前景挡脸、主体过小与人-物距离；加 `--strict` 在严重遮挡时返回退出码 3。
