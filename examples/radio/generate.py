"""Generate three Mandarin test shots, a slower first read and an orange reference.

From the repository root:
  python3 examples/radio/generate.py --audio-only
  python3 examples/radio/generate.py --font path/to/CJK-font.ttc

Both modes need Python 3.9+ and espeak-ng on PATH with its Mandarin (cmn)
data. Tested synthesis: eSpeak NG 1.52.0, a local formant synthesizer, not
human recordings. Full generation also needs Pillow >= 9.1, NumPy, an installed
CJK font and ffmpeg with libx264 and AAC. No playback, downloads or external
services. Files of the same names in examples/radio/out are replaced; use
--out to select a separate directory. The original whale example is read only.
"""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
import wave

HERE = Path(__file__).resolve().parent
LINES = [
    dict(heading='小鲸鱼钓到了什么？', detail='小鲸鱼的尾巴上，藏着一颗星星。', cue='尾巴'),
    dict(heading='原来是开关', detail='轻轻拉一下，金色的小星星。', cue='金色'),
    dict(heading='一肚子星光', detail='肚子亮起来了，晚安，小鲸鱼。', cue='晚安'),
]


def speak(path, text, speed):
    subprocess.run(['espeak-ng', '-v', 'cmn', '-s', str(speed), '-w', path, text], check=True)
    with wave.open(str(path), 'rb') as src:
        duration = src.getnframes() / src.getframerate()
        if duration <= 0:
            raise ValueError(f'Empty speech: {path}')
        return duration


def voices(out):
    for n, line in enumerate(LINES, 1):
        if not line['cue'] or line['detail'].count(line['cue']) != 1:
            raise ValueError(f'Expected one cue in line {n}')
        speak(out / f'voice{n}.wav', line['detail'], 150)
    speak(out / 'slow1.wav', LINES[0]['detail'], 112)
    (out / 'copy.json').write_text(json.dumps(LINES, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *args], check=True)


def reference(draw, font, out, tmp):
    inputs, audio, filters = [], [], []
    for i, seconds in enumerate((3.5, 3.75, 3.0)):
        image, wav = tmp / f'card{i}.png', tmp / f'ref{i}.wav'
        draw['reference'](i + 1, font).save(image)
        duration = speak(wav, draw['REF'][i][1] + '。', 165)
        if duration + .1 > seconds:
            raise ValueError('Speech exceeds card length; check the eSpeak NG version.')
        inputs.extend(['-loop', '1', '-framerate', '24', '-t', str(seconds), '-i', image])
        audio.extend(['-i', wav])
        filters.append(f'[{i+3}:a]adelay=100,apad=whole_dur={seconds}[a{i}]')
    filters += ['[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
                '[a0][a1][a2]concat=n=3:v=0:a=1,aresample=48000[a]']
    ffmpeg(*inputs, *audio, '-filter_complex', ';'.join(filters), '-map', '[v]', '-map', '[a]',
           '-c:v', 'libx264', '-crf', '15', '-c:a', 'aac', '-b:a', '128k',
           '-movflags', '+faststart', out / 'reference.mp4')


def backdrop(out, tmp):
    photo, bubble = out / 'photo1.png', tmp / 'bubble.png'
    # Give a droplet from the spout a feathered circular alpha channel.
    ffmpeg('-i', photo, '-vf', "crop=92:92:341:164,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':"
           "b='b(X,Y)':a='clip((45-hypot(X-45.5,Y-45.5))*180,0,255)'", bubble)
    filters = ['[0]split[bg][plate]',
               '[bg]scale=1280:1280,crop=720:1280,gblur=sigma=80,eq=saturation=1.3:brightness=-0.1[deep]',
               "[plate]scale=720:720,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':"
               "cr='cr(X,Y)':a='clip(min(Y,H-Y)*2.8,0,255)'[whale]",
               '[deep][whale]overlay=0:280+12*sin(PI*t/2)[v0]',
               '[1]split=6[b1][b2][b3][b4][b5][b6]']
    drops = [(47, 34, 14, 'sin', 1180), (21, 85, 9, 'sin', 1360), (29, 636, 20, 'cos', 1060),
             (17, 46, 16, 'cos', 800), (52, 612, 19, 'sin', 670), (16, 656, 16, 'cos', 748)]
    for n, (size, x, swing, fn, y) in enumerate(drops, 1):
        filters.append(f'[b{n}]scale={size}:{size}[s{n}]')
        filters.append(f'[v{n-1}][s{n}]overlay={x}+{swing}*{fn}(t*PI):{y}-180*t[v{n}]')
    filters.append('[v6]format=yuv420p')
    ffmpeg('-loop', '1', '-framerate', '24', '-i', photo, '-i', bubble,
           '-filter_complex', ';'.join(filters), '-t', '8', '-c:v', 'libx264', '-crf', '16',
           '-movflags', '+faststart', '-an', out / 'backdrop1.mp4')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=HERE / 'out')
    parser.add_argument('--audio-only', action='store_true')
    parser.add_argument('--font', default=os.getenv('SHOW_FONT'), help='CJK font for the reference cards')
    args = parser.parse_args()
    if not args.audio_only and not (args.font and Path(args.font).is_file()):
        parser.error('Set --font to a CJK font file, or use --audio-only.')
    out = args.out.resolve()
    out.mkdir(exist_ok=True, parents=True)
    voices(out)
    if args.audio_only:
        return
    # Import drawing functions only; the whale example keeps its own output directory untouched.
    draw = runpy.run_path(str(HERE.parent / 'whale' / 'draw.py'))
    with TemporaryDirectory(dir=out) as work:
        tmp = Path(work)
        for n, (side, x, y) in enumerate([(384, 664, 488), (648, 216, 141), (562, 68, 310)], 1):
            photo = out / f'photo{n}.png'
            draw['whale'](n).save(photo)
            ffmpeg('-i', photo, '-vf', f'crop={side}:{side}:{x}:{y},scale=864:864:flags=lanczos',
                   out / f'insert{n}.png')
        reference(draw, args.font, out, tmp)
        backdrop(out, tmp)


if __name__ == '__main__':
    main()
