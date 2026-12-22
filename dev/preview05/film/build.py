"""Run with cwd containing crossing.mp4, porthole.mp4 and score/flight.wav."""
import json, subprocess as sp, sys
from pathlib import Path
import cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parent))
from look import paint
cv2.setNumThreads(2)
cuts=json.loads((here/'cuts.json').read_text())
Path('out').mkdir(exist_ok=True)
def make(letter):
    plan=cuts[letter]
    reader=cv2.VideoCapture('crossing.mp4')
    reverse=cv2.VideoCapture('porthole.mp4') if letter=='b' else None
    assert int(reader.get(cv2.CAP_PROP_FPS))==24
    frames=0
    # The exact same mix and final range conversion are applied to all three prints.
    cmd=['ffmpeg','-v','error','-nostdin','-y','-f','rawvideo','-s','1280x720','-pix_fmt','rgb24','-r','24','-i','-',
         '-i','score/flight.wav','-af','volume=2.1dB,afade=t=in:d=0.02,afade=t=out:st=11.72:d=0.28',
         '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
         '-x264-params','colorprim=bt709:transfer=bt709:colormatrix=bt709',
         '-c:v','libx264','-threads','4','-crf','18','-preset','fast','-maxrate','4500k','-bufsize','6400k','-g','24',
         '-c:a','aac','-b:a','192k','-ar','48000','-movflags','+faststart',f'out/{letter}.mp4']
    p=sp.Popen(cmd,stdin=sp.PIPE)
    try:
        for shot in plan:
            assert frames==shot['from'] and shot['motion']=='model'
            while frames<shot['end']:
                ok,src=reader.read();assert ok and src.shape==(720,1280,3)
                if reverse is not None:
                    ok,alternate=reverse.read();assert ok
                    if shot.get('angle')=='porthole':src=alternate
                frame=cv2.cvtColor(src,cv2.COLOR_BGR2RGB)
                if 'crop' in shot:
                    x,y,w,h=shot['crop'];frame=cv2.resize(frame[y:y+h,x:x+w],(1280,720),interpolation=cv2.INTER_CUBIC)
                if letter=='c':frame=paint(frame,frames/287)
                p.stdin.write(frame.tobytes());frames+=1
    finally:
        p.stdin.close();reader.release();rc=p.wait()
        if reverse is not None:reverse.release()
    assert frames==288 and not rc
    print(letter,frames)
if __name__=='__main__':
    with ThreadPoolExecutor(3) as pool:list(pool.map(make,sys.argv[1:] or 'abc'))
