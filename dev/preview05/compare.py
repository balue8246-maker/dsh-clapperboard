#!/usr/bin/env python3
"""python3 compare.py a.mp4 b.mp4 c.mp4 out.mp4

macOS · Python 3 · Pillow >= 8 · FFmpeg (libx264, AAC). No drawtext needed.
Three 16:9 clips in a 1080×1920 review copy. A supplies the clock and sound.
"""
import argparse
import glob
import subprocess
import tempfile
from pathlib import Path

LABELS = ('A · 节奏', 'B · 构图', 'C · 光色')
WIDTH, ROW = 1080, 640
VIDEO_W, VIDEO_H = 1056, 594
LEFT, BAND = (WIDTH - VIDEO_W) // 2, ROW - VIDEO_H
FPS = 24


def system_font():
    from PIL import ImageFont

    # PingFang moved to MobileAsset on some releases. TTC indices also vary.
    fonts = ['/System/Library/Fonts/PingFang.ttc'] + sorted(glob.glob(
        '/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang*.ttc'))
    for path in fonts:
        for index in range(40):
            try:
                font = ImageFont.truetype(path, 30, index=index)
            except OSError:
                break
            if font.getname() == ('PingFang SC', 'Semibold'):
                return font
    for name in ('Hiragino Sans GB.ttc', 'STHeiti Medium.ttc', 'Supplemental/Arial Unicode.ttf'):
        try:
            return ImageFont.truetype('/System/Library/Fonts/' + name, 30)
        except OSError:
            continue
    raise SystemExit('未找到可用的 macOS 中文系统字体。')


def write_labels(path):
    from PIL import Image, ImageDraw

    plate = Image.new('RGBA', (WIDTH, ROW * len(LABELS)))
    draw = ImageDraw.Draw(plate)
    font = system_font()
    for i, text in enumerate(LABELS):
        left, top, _, bottom = draw.textbbox((0, 0), text, font=font)
        y = i * ROW + (BAND - (bottom - top)) // 2
        draw.text((24 - left, y - top), text, font=font, fill='#f5f5f5')
    plate.save(path)


def filter_graph():
    rows = []
    for i in range(3):
        # Only A may end the stack. Hold a short B or C on its last frame.
        hold = ',tpad=stop_mode=clone:stop=-1' if i else ''
        rows.append(f'[{i}:v:0]setpts=PTS-STARTPTS,fps={FPS},'
                    f'scale={VIDEO_W}:{VIDEO_H}:flags=lanczos,setsar=1,format=yuv420p,'
                    f'pad={WIDTH}:{ROW}:{LEFT}:{BAND}:color=0x111214{hold}[r{i}]')
    rows.append('[r0][r1][r2]vstack=inputs=3:shortest=1[stack]')
    rows.append('[stack][3:v:0]overlay=eof_action=repeat:repeatlast=1[out]')
    return ';'.join(rows)


def main():
    parser = argparse.ArgumentParser(description='三版竖屏同看，时长和声音取自 A。')
    for key in ('a', 'b', 'c', 'out'):
        parser.add_argument(key, type=Path, metavar=f'{key}.mp4')
    args = parser.parse_args()
    inputs = [args.a, args.b, args.c]
    for clip in inputs:
        if not clip.is_file():
            parser.error(f'找不到输入文件 {clip}')
        if args.out.exists() and args.out.samefile(clip):
            parser.error('输出路径不能指向任一输入文件。')

    # Assemble beside the destination so a failed encode leaves prior work intact.
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        png = Path(temp) / 'labels.png'
        movie = Path(temp) / 'compare.mp4'
        write_labels(png)
        cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin']
        for clip in inputs:
            cmd += ['-i', str(clip.resolve())]
        cmd += ['-framerate', str(FPS), '-i', str(png), '-filter_complex', filter_graph(),
                '-map', '[out]', '-map', '0:a:0', '-af', 'apad', '-shortest',
                '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', str(FPS),
                '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(movie)]
        subprocess.run(cmd, check=True)
        movie.replace(args.out)


if __name__ == '__main__':
    main()
