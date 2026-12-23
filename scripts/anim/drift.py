from PIL import Image
import numpy as np, sys
os_=__import__('os'); os_.chdir(os_.path.join(os_.path.dirname(os_.path.abspath(__file__)),'..','.gen','anim-pilot'))
def load(s,i): return np.asarray(Image.open(f'{s}/sheet/aligned/f{i:02d}.png').convert('L'),dtype=float)
def off(a,b,box,r=12):
    x0,y0,x1,y1=box; t=a[y0:y1,x0:x1]; best=None
    for dy in range(-r,r+1):
        for dx in range(-r,r+1):
            d=np.abs(b[y0+dy:y1+dy,x0+dx:x1+dx]-t).mean()
            if best is None or d<best[0]: best=(d,dx,dy)
    return best[1:]
# boxes on parts that never move (feet or machine base)
import json,os
B={e['slug']:e['stable'] for e in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'spec.json')))['exercises'] if 'stable' in e}
for s in (sys.argv[1:] or B):
    x0,y0,x1,y1=B[s]; bx=(max(x0,12),max(y0,12),min(x1,580),min(y1,875)); a=load(s,1); o=[off(a,load(s,i),bx) for i in range(2,13)]
    print(s,'max dx',max(abs(x) for x,y in o),'max dy',max(abs(y) for x,y in o),o)
