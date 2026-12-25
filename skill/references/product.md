# 产品镜头不走样

先把下面的内容存成 `产品.json`，和负责人给的平面标签 `label.png` 放在一起。没有标签就删掉 `label` 那一行，先看形状。命令从技能目录运行，输出放在片子目录里。

```bash
uv run --script scripts/product_shot.py 产品.json --still 0.5 -o look.jpg
# 看清字、尺寸、瓶底和左右方向，再拍整镜
uv run --script scripts/product_shot.py 产品.json -o shots/p1.mp4
```

```json
{
  "body":{"shape":"box","width":7,"depth":4,"height":10,"material":"paper","color":"#40706f"},
  "label":{"image":"label.png","face":"front","bottom":2,"width":5},
  "stage":"wood","background":"#c6b7a6","light":"warm",
  "start":[-12,6,46.5],"end":[10,4,42.5],"spin":0,
  "size":[1280,720],"fps":24,"frames":96
}
```

- **放进剪辑表。** 照这一行写，动作检查认得它：`{"id":"s01","src":"../shots/p1.mp4","kind":"blender","motion":"product","frames":96}`，`size` 和 `fps` 与 `产品.json` 一致。片子只有这一镜也一样。
- **看图再调。** `--still` 从 0（开头）到 1（结尾），不是秒数。整镜旁有 `p1_sheet.jpg`，对照首、中、尾看。报「没打开」就请负责人到「模型」→「高阶功能」打开，说完停下等他，不找别的软件代替。
- **量实物，全部用厘米。** `box` 纸盒、`square` 方瓶用宽、深、高，方瓶可写圆角半径 `bevel`；`can` 易拉罐用 `radius` 半径、`height` 高；`round` 圆瓶用 `"profile":[[3,0],[3,8],[1,10]]` 从下到上写每层的半径和高度。瓶盖另加 `"cap":{"radius":1.5,"height":2,"material":"metal","color":"#373536"}`。另三份可直接试的例子在 `templates/product/`。
- **材质和光。** `glass` 玻璃可加 `"liquid":"#cd803d"` 指定液体颜色；`gloss` 亮塑料、`matte` 磨砂塑料、`metal` 金属、`paper` 纸。`stage` 选 `plain` 素色无缝、`stone` 石台、`wood` 木桌或 `clear` 透明底；`background` 改主色。`light` 选 `clean` 明亮、`side` 暗调侧光、`warm` 暖光。透明底试看用 PNG，MP4 没有透明通道，另加 `--mask` 可得无损黑白轮廓（单张 PNG，整镜 MKV，玻璃也算在内）。
- **镜头。** `start`、`end` 依次是左右角度（正数往右）、高低角度（正数从上往下看）、到产品中心的距离。先试含盖总高的 4.5 倍。`spin` 是产品自己转多少度。只改其中一项更容易看出效果。
- **标签不重画。** 用原始 sRGB PNG，可带透明；不要拿斜拍的瓶身照片。`face` 选 `front/right/back/left`，`bottom` 是下边离底多高，`width` 是展开的宽。高度按原图比例算，圆瓶和罐沿直筒弯过去，不跨瓶肩。图从左到右贴，字面不吃灯光，用标准颜色显示。透视、缩小和压片仍会让细字变软，必须放大检查；看不清就拉近或把镜头转正。

**只用它拍整镜的产品特写。** 需要人、植物和生活气息的镜头交给视频模型，别把整个瓶子贴进另一镜，会像贴纸。前后两镜先对齐光从哪边来、背景冷暖和运动方向，再用 `print.py` 给两镜同样的轻颗粒，例如 `--grade off --soften 0 --grain 0.015`；剪辑时已经统一处理就不再做一遍。

用 EEVEE 保速度，玻璃是透明外壳加有色内层，不算真实折射，看着偏塑料：要拍玻璃瓶，先出一张给他看过再拍整镜。M4 实测 720p、4 秒，约 24–42 秒；平常试看约 1 秒，首次准备可能超过 10 秒。
