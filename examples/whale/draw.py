"""Original illustration plates for the three-shot Clapperboard example.

Run `python3 draw.py` with Pillow, numpy and ffmpeg. Set SHOW_FONT to a CJK
font file if neither Hiragino Sans GB nor Noto Sans CJK is installed.
Everything except the type is drawn below; no source media or network calls.
"""
from pathlib import Path
from math import cos, sin, pi
import json
import os
import random
import subprocess

import numpy as np
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
S = 3
SIZE = (1000*S, 1000*S)
MILK, GOLD, INK = '#fff9db', '#ffc661', '#182c48'


def xy(p):
    return tuple(round(a*S) for a in p)


def curve(p, *arcs):
    pts = [p]
    for a,b,c,d,x,y in arcs:
        u,v = pts[-1]
        for i in range(1,61):
            t = i/60
            k = 1-t
            pts.append((k**3*u+3*k*k*t*a+3*k*t*t*c+t**3*x,
                        k**3*v+3*k*k*t*b+3*k*t*t*d+t**3*y))
    return pts


def shape(pts):
    m = Image.new('L', SIZE)
    ImageDraw.Draw(m).polygon([xy(p) for p in pts], fill=255)
    return m


def oval(x,y,rx,ry=None):
    ry = ry or rx
    m = Image.new('L', SIZE)
    ImageDraw.Draw(m).ellipse(xy((x-rx,y-ry,x+rx,y+ry)), fill=255)
    return m


def dot(x,y,r,color,ry=None):
    ry = ry or r
    ImageDraw.Draw(im).ellipse(xy((x-r,y-ry,x+r,y+ry)), fill=color)


def line(pts,color,w):
    draw = ImageDraw.Draw(im)
    draw.line([xy(p) for p in pts], fill=color, width=round(w*S), joint='curve')
    for x,y in [pts[0],pts[-1]]:
        dot(x,y,w/2,color)


def wash(mask, color, blur=0, strength=1, clip=None):
    if blur:
        mask = mask.filter(ImageFilter.GaussianBlur(S*blur))
    if clip is not None:
        mask = ImageChops.multiply(mask,clip)
    if strength!=1:
        mask = mask.point(lambda v: v*strength)
    im.paste(color, (0,0,*SIZE), mask)


def shade(mask,x,y,rx,ry,*colors):
    # Elliptical, multi-stop ceramic glaze; compute the bounding tile only.
    l,t,r,b = mask.getbbox() if mask is not None else (0,0,*SIZE)
    cols = [ImageColor.getrgb(c) for c in colors]
    xx = np.arange(l,r,dtype=np.float32)/S
    yy = np.arange(t,b,dtype=np.float32)/S
    dist = np.sqrt(((xx-x)/rx)**2+((yy[:,None]-y)/ry)**2)
    s = np.clip(dist*255,0,255).astype(np.uint8)
    stops = np.linspace(0,255,len(cols))
    lut = np.array([np.interp(np.arange(256),stops,ch) for ch in zip(*cols)]).T.astype(np.uint8)
    im.paste(Image.fromarray(lut[s]),(l,t),mask.crop((l,t,r,b)) if mask is not None else None)


def start(seed,colors):
    global im
    random.seed(seed)
    im = Image.new('RGB',SIZE)
    shade(None,395,346,680,760,*colors)


def finish(seed):
    img = im.resize((1080,1080), Image.Resampling.LANCZOS)
    grain = np.random.default_rng(seed).normal(0,2.4,(1080,1080,1))
    return Image.fromarray(np.clip(np.array(img)+grain,0,255).astype(np.uint8))


def spark(x,y,r,c=MILK):
    pts = []
    for i in range(64):
        a = pi*i/32
        pts.append(xy((x+.72*r*cos(a)**3,y+r*sin(a)**3)))
    ImageDraw.Draw(im).polygon(pts,fill=c)


def dust(count, palette):
    for i in range(count):
        x,y = random.uniform(0,1000),random.uniform(0,1000)
        color = random.choice(palette)
        if i%12:
            dot(x,y,random.uniform(.8,3.8),color)
        else:
            spark(x,y,random.uniform(5,16),color)


def pearl(x,y,r):
    shade(oval(x,y,r),x-r*.36,y-r*.5,r*1.55,r*1.52,
          '#fffef6','#ffed9f','#f6a447','#b45726','#ffcd69')
    dot(x-r*.4,y-r*.41,r*.23,'#ffffff')


def smile(x,y,r,c=INK):
    line(curve((x-r,y), (x-r*.62,y+r*.95,x+r*.65,y+r*.95,x+r,y)),c,r*.3)


def star_shape(x,y,r):
    v = []
    for i in range(10):
        a = i*pi/5-pi/2
        h = r*(.58 if i%2 else 1.1)
        v.append((x+h*cos(a),y+h*sin(a)))
    # Round each point into a plump enamel corner.
    p = []
    for i,(a,b) in enumerate(v):
        k = .18 if i%2 else .32
        l,t = v[i-1]
        u,w = v[(i+1)%10]
        p += curve((a+(l-a)*k,b+(t-b)*k),(a,b,a,b,a+(u-a)*k,b+(w-b)*k))
    return p


def pendant(x,y,r,top,bright=False):
    z = r/100
    line([(x,top),(x,y-r*.96)],'#ae582f',4*z)
    for j in range(50):
        h = y-r*(1.14+.19*j)
        if h<top: break
        pearl(x,h,7.2*z)
    pearl(x,y-r*.977,r*.104)
    if bright:
        wash(oval(x,y,r*.97), '#ffb02b', r*.42,.5)
    shade(shape(star_shape(x,y+6*z,r)),x-r*.2,y-r*.54,r,r*1.7,
          '#ffe484','#ef9b2f','#bc5329','#ffb657')
    shade(shape(star_shape(x,y,r*.979)),x-r*.23,y-r*.48,r*1.26,r*1.42,
          '#fffde6','#fff2a2','#ffcf4e','#ff9632','#ffd667')
    line(curve((x-20*z,y-58*z), (x-10*z,y-78*z,x-6*z,y-90*z,x+3*z,y-90*z)),'#fffef2',5*z)
    dot(x-69*z,y-27*z,7*z,'#ffffe8',3*z)
    for sign in (-1,1):
        px = x+sign*28*z
        dot(px,y,6*z,'#662f28',8.8*z)
        dot(px-1.8*z,y-3.9*z,2*z,MILK)
        dot(x+sign*42*z,y+13*z,11*z,'#ff9565',5.8*z)
    smile(x,y+6*z,8*z,'#75352a')


def whale(n):
    if n==2:
        start(21,['#fff4cb','#ffe7cc','#ffa384','#d35460'])
        dust(90,[MILK,'#fffef8','#ffae6d'])
        for s in (-1,1):
            for i in range(3):
                x,y = 500+s*(290+42*i),320+80*i
                line([(x,y),(x+10*s,y+90-12*i)],MILK,7-i)
            for i in range(2):
                line([(500+s*(308+35*i),648-i*43),(500+s*(308+35*i),724-i*43)],'#bd5540',8)
                line([(500+s*(308+35*i)+23,697-i*43),(500+s*(308+35*i),727-i*43),
                      (500+s*(308+35*i)-23,697-i*43)],'#bd5540',8)
        wash(shape(star_shape(519,620,295)), '#c64329',31,.46)
        pendant(500,564,294,-48,True)
        for x,y,r in [(307,237,45),(228,341,15),(719,252,27),(811,585,25),(380,864,15)]:
            spark(x,y,r,'#fffefe')
        return finish(n)

    night = n==3
    start(n, ['#286691','#204475','#17244e','#100e2f'] if night else
          ['#fffbea','#ccf4e8','#86d4d5','#4eabc2'])
    dust(215 if night else 90, [MILK,'#88e4e6',GOLD] if night else [MILK,'#fefdf7','#7eced4'])
    if night:
        wash(oval(438,618,277,152),'#ffae36',90,.57)
        for x,y,r in [(152,302,30),(236,229,13),(496,124,21),(540,227,37),(613,175,14),
                      (142,744,25),(610,801,28),(715,760,16),(486,883,23),(876,523,16)]:
            wash(oval(x,y,r*.56),GOLD,r*.68,.85)
            spark(x,y,r,'#ffe69a')
    else:
        for x,y,r in [(172,298,26),(503,164,34),(562,236,16),(631,765,32),(153,720,20)]:
            spark(x,y,r,'#fffdf0')
    wash(oval(429,818,234,20),'#151832' if night else '#197a9c',27,.51)
    wash(oval(425,808,145,9),'#ffd868' if night else '#258ba6',12,.42)
    # Three floating, glazed droplets above the blowhole.
    for x,y,r in [(358,194,43),(277,233,23),(425,119,16)]:
        shade(oval(x,y,r),x-r*.4,y-r*.45,r*1.63,r*1.6,
              '#fffde8','#78eaf0','#229bce','#17609f','#98eeef')
        dot(x-r*.32,y-r*.43,r*.25,'#fffef1',r*.19)
        dot(x+r*.52,y+r*.48,r*.11,'#83faff')
    pendant(793,653,104,389,night)
    # Fluke and belly are a single continuous outline, not layered circles.
    body = shape(curve((70,522), (70,350,251,239,437,279), (612,315,650,552,751,391),
          (688,376,641,302,669,204), (678,174,689,167,711,190), (767,246,810,213,806,326),
          (829,279,875,278,920,311), (942,327,947,337,925,350), (883,374,880,407,810,405),
          (752,587,633,755,390,755), (195,755,70,656,70,522)))
    shade(body,272,326,542,489,*(['#6ddcdf','#178cc5','#254e95','#1a255c','#2873a3'] if night else
                               ['#a0f5e7','#4cd4d9','#1bacc9','#1576b4','#12569a']))
    base = im.copy()
    shade(body,692,190,256,244,*(['#81e4ea','#2c9fd4','#2d529a','#202c68'] if night else
                               ['#bdfff3','#48cfdc','#179ac4','#146cb0']))
    fluke = oval(824,247,235,171).filter(ImageFilter.GaussianBlur(S*30))
    im.paste(base,(0,0),ImageChops.invert(fluke))
    # Warm lower light through the opal belly and its gold rim.
    belly_line = curve((57,553), (197,657,374,564,519,607), (604,632,700,566,792,456))
    belly = ImageChops.multiply(shape(belly_line+[(797,799),(52,799)]),body)
    if night:
        wash(belly,GOLD,44,.73,body)
    shade(belly,339,650,409,153,*(['#ffffff','#fffbd4','#ffde79','#ffab42','#f67d32'] if night else
                                  ['#fffefa','#fffae9','#fff3d4','#e3e7d5','#afe0e4']))
    seam = Image.new('L',SIZE)
    ImageDraw.Draw(seam).line([xy(p) for p in belly_line],fill=255,width=S*6)
    wash(seam,'#fff69b' if night else '#f3b85c',clip=body)
    for x,y in [(202,610),(277,608),(357,602),(434,595)]:
        path = curve((x,y+6),(x+1,y+50,x+22,742,x+57,780))
        ribs = Image.new('L',SIZE)
        ImageDraw.Draw(ribs).line([xy(p) for p in path],fill=255,width=4*S)
        wash(ribs,'#f0a444' if night else '#97adba',strength=.35,clip=belly)
    # Painted constellation, flipper, and a gold hinge.
    for x,y,r in [(405,368,16),(453,391,10),(492,357,19),(532,429,10),(589,446,16)]:
        spark(x,y,r,'#ffda6c' if night else '#dbfcff')
    fin = shape(curve((432,529), (519,492,572,581,610,635), (630,673,595,679,564,676),
                      (490,667,394,592,432,529)))
    wash(ImageChops.offset(fin,2*S,16*S),'#112d57',15,.55)
    shade(fin,471,540,150,142,'#83e4e2','#40bed7','#2376b4','#19428b','#74bdcb')
    line(curve((447,537),(467,527,498,534,515,546)),'#97eff0',5)
    pearl(446,551,11)
    line(curve((139,423),(161,385,192,362,222,346)),'#c6fffb',13)
    dot(253,334,10,'#d6fffb',7)
    line(curve((691,221),(686,243,689,262,694,272)),'#dcfff3',7)
    wash(oval(328,530,47,27),'#ff897e',9,.93)
    for k in range(3):
        line([(308+16*k,538),(315+16*k,525)],'#ffc6ad',4)
    if night:
        smile(274,480,30)
        line([(247,484),(233,475)],INK,5)
        line([(257,494),(242,491)],INK,5)
    else:
        dot(268,480,27,INK,34)
        dot(259,467,9,'#ffffff')
        dot(277,493,4,'#8cdfe8')
    smile(152,537,21)
    return finish(n)


def mandarin(n):
    start(90+n,[['#fffcc9','#ffe5bc','#ffa774'],
                ['#71d0bc','#287174','#123b53'],
                ['#9087d9','#4d5289','#28204d']][n-1])
    dust(128,[MILK,GOLD,'#ffffff'])
    wash(oval(508,875,282,30),'#532329',30,.48)
    shade(oval(500,569,361,297),370,402,539,507,
          '#ffec91','#ffbf36','#ff8423','#ea421a','#ad2726')
    for i in range(390):
        x,y = random.uniform(145,854),random.uniform(570,844)
        if ((x-500)/352)**2+((y-569)/287)**2<1:
            dot(x,y,random.uniform(1,3),'#eb6720')
            dot(x,y+2,1,'#ffbd48')
    dot(500,563,360,'#ac4521',80)
    dot(500,552,361,'#ffe58f',80)
    dot(500,551,334,'#a53c20',67)
    if n>1:
        # The shy occupant appears a little at a time.
        y = 553 if n==2 else 394
        chick = ImageChops.multiply(oval(500,y,231,201),oval(500,320,345,291))
        shade(chick,436,y-88,285,315,'#fffef1','#fff9af','#ffe672','#ffa529')
        for x in [415,585]:
            dot(x,y-19,19,'#52212b',25)
            dot(x-6,y-28,6,'#fffef2')
        if n==3:
            for x in [359,641]:
                dot(x,y+18,34,'#ff9a6b',19)
            for x in [305,695]:
                shade(oval(x,562,63,73),x-12,521,90,120,'#fffbe6','#ffe88a','#ffa92f')
            for x,y0 in [(458,163),(510,140),(553,171)]:
                dot(x,y0+33,24,'#ffe775',46)
            dot(500,y+24,39,'#d75020',26)
            dot(500,y+12,44,'#ff9227',21)
            dot(485,y+7,9,'#fff4bf',4)
    if n<3:
        off = 0 if n==1 else -174
        cap = ImageChops.multiply(oval(500,565+off,361,298),
                                  shape(curve((133,551+off),(219,642+off,779,642+off,867,551+off))+[(900,0),(100,0)]))
        shade(cap,346,337+off,596,422,'#ffe89a','#ffca36','#ff9021','#f45c13','#cc3617')
        line(curve((221,427+off),(243,395+off,264,379+off,297,363+off)),MILK,14)
        dot(327,348+off,11,MILK,7)
        h = 279+off
        dot(498,h+9,57,'#cc6617',14)
        line(curve((499,h),(500,h-50,490,h-73,455,h-97)),'#2e593a',22)
        leaf = shape(curve((496,h-41),(551,h-161,670,h-155,755,h-128),
                           (680,h-88,637,h+42,496,h-41)))
        shade(leaf,589,h-132,190,146,'#d5ee7e','#6bbb4c','#1c8446','#105556')
        line(curve((502,h-40),(595,h-95,634,h-105,693,h-114)),'#dbeb77',5)
    pearl(500,638,33)
    for x,y,r in [(142,367,40),(209,268,21),(810,301,28),(875,412,13),(131,733,16),(800,806,22)]:
        spark(x,y,r)
    return finish(20+n)


REF = [('这颗橘子会叫？','贴近一点，里面有叽叽声'),
       ('轻轻揭开盖子','两只小眼睛，正偷偷看你'),
       ('早安，小橘鸡','原来橘子是它的小被窝')]


def reference(n,font):
    bg = ['#fff0d1','#2b6868','#292347'][n-1]
    color = '#153634' if n==1 else '#fff4dd'
    canvas = Image.new('RGB',(1080,1920),bg)
    draw = ImageDraw.Draw(canvas)
    def text(s,y,size,bold=False):
        face = ImageFont.truetype(font,size,index=int(bold and 'Hiragino' in font))
        draw.text((540,y),s,font=face,fill=color,anchor='mm',stroke_width=2 if bold else 0)
    text('橘子里的秘密',149,47)
    text(REF[n-1][0],307,105,True)
    text(REF[n-1][1],1563,56)
    text(f'0{n}   /   03',1764,36)
    art = mandarin(n).resize((930,930),Image.Resampling.LANCZOS)
    mask = Image.new('L',(930,930))
    ImageDraw.Draw(mask).ellipse((0,0,929,929),fill=255)
    canvas.paste(art,(75,480),mask)
    return canvas.resize((540,960),Image.Resampling.LANCZOS)


def main():
    spec = json.loads((ROOT/'copy.json').read_text())
    for line_spec in spec['lines']+spec['openings']:
        assert len(line_spec['heading'])<=12 and len(line_spec['detail'])<=18
        assert line_spec['cue'] and line_spec['cue'] in line_spec['detail']
    font = next(p for p in [os.getenv('SHOW_FONT'),'/System/Library/Fonts/Hiragino Sans GB.ttc',
                           '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'] if p and Path(p).is_file())
    OUT.mkdir(exist_ok=True)
    for n in (1,2,3):
        whale(n).save(OUT/f'whale-{n}.png')
    cards = [reference(n,font) for n in (1,2,3)]
    subprocess.run(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','540x960',
                    '-framerate','1/2','-i','pipe:0','-vf','fps=24','-c:v','libx264','-crf','15',
                    '-pix_fmt','yuv420p','-movflags','+faststart',str(OUT/'reference.mp4')],
                   input=b''.join(card.tobytes() for card in cards),check=True)
    for n,card in enumerate(cards,1):
        card.save(OUT/f'reference-{n}.png')


if __name__ == '__main__':
    main()
