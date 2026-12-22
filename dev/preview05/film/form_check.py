import cv2,numpy as np,json,subprocess as sp
from pathlib import Path
plan=json.loads(Path(__file__).with_name('cuts.json').read_text())
assert [s['from'] for s in plan['a'][1:]]==[round(n*288/311) for n in (84,157,195,279)]
for code in 'abc':
    path=f'out/{code}.mp4'
    info=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-of','json',path]))['streams']
    v,a=info
    assert (int(v['nb_frames']),v['width'],v['height'],v['r_frame_rate'],v['color_space'])==(288,1280,720,'24/1','bt709')
    assert a['codec_name']=='aac' and abs(float(a['duration'])-12)<.05
    r=cv2.VideoCapture(path);prev=None;delta=[];colors=[]
    if code=='a':
        original=cv2.VideoCapture('crossing.mp4');crop_ids=[];errors=[]
    for i in range(288):
        ok,f=r.read();assert ok
        f=cv2.resize(f,(160,90),interpolation=cv2.INTER_AREA).astype('float32')
        if code=='a':
            # A quick bank can change more pixels than a cut. Recover the actual
            # camera crop from the decoded frame instead of ranking scene scores.
            ok,source=original.read();assert ok
            distances=[]
            for shot in plan['a']:
                x,y,w,h=shot.get('crop',[0,0,1280,720])
                reference=cv2.resize(source[y:y+h,x:x+w],(160,90),interpolation=cv2.INTER_AREA)
                distances.append(np.abs(reference-f).mean())
            errors.append(min(distances));crop_ids.append(int(np.argmin(distances)))
        if prev is not None:delta.append(float(np.abs(f-prev).mean()))
        prev=f
        colors.append((np.abs(f-[116,162,220])<20).all(axis=2).mean())
    r.release()
    strong=sorted(np.argsort(delta)[-4:]+1)
    print(code, 'warm',round(float(np.mean(colors)),3),'strong',list(map(int,strong)), 'motion',round(float(np.mean(delta)),2))
    if code=='a':
        original.release()
        transitions=list(map(int,np.flatnonzero(np.diff(crop_ids))+1))
        print('observed transitions',transitions,'max pixel error',round(float(max(errors)),2))
        assert transitions==[s['from'] for s in plan['a'][1:]] and max(errors)<8
    if code=='c':assert .4<=np.mean(colors)<=.72
