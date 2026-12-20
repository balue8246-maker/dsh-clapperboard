## 重拍《晚安小鲸灯》

在仓库根运行。需要 macOS、Node 22+、Chrome、FFmpeg / ffprobe、Python 3 和可用中文字体。先读 [Popost 许可](https://unpkg.com/popost@4.6.31/LICENSE)。以下命令下载依赖，示例本身不需要云服务或 API Key。

```sh
npm install --ignore-scripts --no-package-lock
python3 -m venv .venv
.venv/bin/python -m pip install pillow numpy
.venv/bin/python examples/whale/draw.py
node examples/whale/replay.mjs
```

`out/` 是程序画出的插图和参考片。`runs/` 每次另开一个目录，保留三版成片及图文工程，不覆盖上次输出。若系统未找到中文字体，绘制前把 `SHOW_FONT` 指向本机中文字体文件。

可以只改 [copy.json](copy.json) 再运行最后一行。`lines` 是三镜，首镜用第一组文案；`openings` 的第二、三项分别替换首镜。`cue` 必须在本镜 `detail` 里原样出现一次。试着把 A 的「星星」换成「尾巴」，看哪一版把线索藏得更久。
