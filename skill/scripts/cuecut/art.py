"""Two registered caption plates. Only text/layout come in; no media or font paths."""
import glob
import json
import os
import sys
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, LEFT, MEASURE = 720, 1280, 52, 594
INK, PAPER, SUN = '#07182b', '#fffdf6', '#ffda68'


def family():
    # The order of faces in PingFang.ttc changed between macOS releases.
    for path in ['/System/Library/Fonts/PingFang.ttc'] + sorted(glob.glob(
            '/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang*.ttc')):
        faces = {}
        for i in range(40):
            try:
                face, weight = ImageFont.truetype(path, 32, index=i).getname()
            except OSError:
                break
            if face == 'PingFang SC':
                faces[weight] = (path, i)
        if 'Semibold' in faces and 'Medium' in faces:
            return faces['Semibold'], faces['Medium']
    for path in ['/System/Library/Fonts/Hiragino Sans GB.ttc',
                 '/System/Library/Fonts/STHeiti Medium.ttc',
                 '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
                 '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc']:
        if os.path.isfile(path):
            bold = path.replace('Regular', 'Bold')
            return (bold if os.path.isfile(bold) else path, 0), (path, 0)
    raise SystemExit('请先安装苹方或思源黑体 Noto Sans CJK')


def typeset(text, face, sizes, lines, accent=(0, 0)):
    """Balance the measure; favour phrase, cue and Latin word boundaries."""
    for size in sizes:
        font = ImageFont.truetype(face[0], size, index=face[1])
        advances = [0]
        for char in text:
            advances.append(advances[-1] + font.getlength(char))

        @lru_cache(None)
        def wrap(i, left):
            if i == len(text):
                return 0, []
            if not left:
                return float('inf'), []
            best = float('inf'), []
            for j in range(i+1, len(text)+1):
                width = advances[j] - advances[i]
                if width > MEASURE:
                    break
                cost, rest = wrap(j, left-1)
                cost += ((MEASURE - width) / MEASURE) ** 2
                if j < len(text):
                    if text[j] in '，。！？、；：」）,.!?;: ' or text[j-1] in '「（(':
                        cost += 4
                    if all(ch.isascii() and ch.isalnum() for ch in text[j-1:j+1]):
                        cost += 2
                    if accent[0] < j < accent[1]:
                        cost += 1
                    if text[j-1] in '，。！？、；：,.!?;: ':
                        cost -= .12
                if cost < best[0]:
                    best = cost, [(i, j)] + rest
            return best

        cost, rows = wrap(0, lines)
        if cost < float('inf'):
            return font, rows
    raise SystemExit('这一镜的字排不下，请缩短标题或口播字幕')


def plates(data):
    heading, detail, cue = (data[key] for key in ('heading', 'detail', 'cue'))
    start = detail.index(cue)
    stop = start + len(cue)
    bold, medium = family()
    title, titles = typeset(heading, bold, range(70, 41, -2), 2)
    caption, rows = typeset(detail, medium, range(43, 29, -2), 4, (start, stop))
    leading, pitch = title.size + 11, caption.size + 17
    height = len(titles)*leading + 21 + len(rows)*pitch
    top = data['layout'] == 'top'
    y0 = 109 if top else H - 149 - height
    # Send the centre of the unlettered area to the moving insert. Leave
    # room for its lift-in, the accent rule, and the bottom player controls.
    print((y0 + height + 24 + 1170)//2 if top else (64 + y0 - 56)//2)
    # A deep-blue graduated burn keeps white captions legible over pale footage.
    wash = Image.new('RGBA', (1, H))
    for y in range(H):
        gap = y-y0-height if top else y0-y
        a = min(1, max(0, (gap+135)/380))
        wash.putpixel((0, y), (4, 17, 36, round(211 - 196*a*a*(3-2*a))))
    wash = wash.resize((W, H))
    for active, filename in [(False, 'quiet.png'), (True, 'stress.png')]:
        face = Image.new('RGBA', (W, H))
        draw = ImageDraw.Draw(face)
        draw.rectangle((LEFT, y0-23, LEFT+66, y0-18), fill=SUN)
        y = y0
        for i, j in titles:
            draw.text((LEFT, y+leading//2), heading[i:j].strip(), font=title,
                      anchor='lm', fill=PAPER, stroke_width=1)
            y += leading
        y += 21
        for i, j in rows:
            while i < j and detail[i].isspace():
                i += 1
            mid = y + pitch//2
            lo, hi = max(i, start), min(j, stop)
            if active and lo < hi:
                x = LEFT + caption.getlength(detail[i:lo])
                end = x + caption.getlength(detail[lo:hi])
                r = caption.size//2 + 5
                draw.rounded_rectangle((x-3, mid-r, end+3, mid+r), 6, fill=SUN)
                draw.text((x, mid), detail[lo:hi], font=caption, anchor='lm', fill=INK)
                draw.text((end, mid), detail[hi:j], font=caption, anchor='lm', fill=PAPER)
                j = lo
            draw.text((LEFT, mid), detail[i:j], font=caption, anchor='lm', fill=PAPER)
            y += pitch
        shadow = Image.new('RGBA', face.size, (3, 9, 24))
        shadow.putalpha(face.getchannel('A').filter(ImageFilter.GaussianBlur(5)))
        plate = Image.alpha_composite(wash, shadow)
        plate.alpha_composite(face)
        with open(filename, 'xb') as output:
            plate.save(output, format='PNG', compress_level=2)


if __name__ == '__main__':
    plates(json.load(sys.stdin))
