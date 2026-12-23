"""Request one 12-pose sheet per exercise in spec.json, into scripts/.gen/anim-pilot/<slug>/sheet12/."""
import subprocess, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
R=Path(__file__).resolve().parents[1]/".gen/anim-pilot"
# An existing sheet is never overwritten: rename it first to redo one.
spec={e['slug']:e for e in json.loads(Path(__file__).with_name('spec.json').read_text(encoding='utf-8'))['exercises']}
HEAD="Fitness instruction illustration, a normal gym movement. The reference images are key poses of the same athlete with the same camera. Draw one sheet of 12 poses in a 4-column by 3-row grid, read left to right then top to bottom. "
TAIL=" Evenly spaced steps, each pose slightly different from the one before. Equal cell sizes; static equipment, feet and figure at exactly the same place and scale in every cell; same art style, outfit, face and plain background. Exactly two arms and two legs. No text or numbers."
UPDOWN="Cell 1 equals Image 1. Cells 2 to 4 move gradually to Image 2 (cell 4 equals Image 2). Cells 5 to 7 continue gradually to Image 3 (cell 7 equals Image 3). Cells 8 to 12 return gradually the same way, so cell 12 leads back into cell 1. "
TWO="Image 1 is one end of the movement and Image 2 the other. Cell 1 equals Image 1. Cells 2 to 6 move in equal steps toward Image 2 (cell 7 equals Image 2). Cells 8 to 12 return in equal steps, so cell 12 leads back into cell 1. "
ALT="Cell 1 equals Image 1 (centre). Cells 2 to 4 rotate gradually to Image 2 (cell 4 equals Image 2). Cells 5 to 7 rotate gradually back to centre (cell 7 equals Image 1). Cells 8 to 10 rotate gradually to Image 3 (cell 10 equals Image 3). Cells 11 and 12 rotate gradually back toward centre. "
def sheet_prompt(s,e):
    mode=e.get('sheet')
    if mode=='cells':
        cells=e.get('cells')
        if not isinstance(cells,list) or len(cells)!=12 or not all(isinstance(cell,str) for cell in cells):
            raise ValueError(f'{s}: cells must be a list of 12 strings')
        return HEAD+'\n'+'\n'.join(f'Cell {n}: {cell}' for n,cell in enumerate(cells,1))+'\n'+e['constant']+TAIL
    if 'sheet' not in e:
        layout=ALT if 'twist' in s else UPDOWN
    elif mode in ('two','updown'):
        layout=TWO if mode=='two' else UPDOWN
    else:
        raise ValueError(f'{s}: unknown sheet mode {mode!r}')
    return HEAD+layout+' '.join(p['move'] for p in e['pairs'])+' '+e['constant']+TAIL

def run(s):
    e=spec[s]; prompt=sheet_prompt(s,e)
    out=R/s/'sheet12'/'sheet.png'; out.parent.mkdir(exist_ok=True)
    cmd=['codex-imagegen-mcp','generate',prompt]
    for k in e['keys']: cmd+=['-i',str(R/s/'keys'/(k+'.png'))]
    r=subprocess.run(cmd+['-a','1:1','-o',str(out)],capture_output=True,text=True)
    print(s,r.returncode,(r.stdout+r.stderr).strip().splitlines()[-1][:250])
if __name__=='__main__':
    if not sys.argv[1:]: sys.exit('usage: sheets.py <slug> [...]  (run pilot.py prep first; one image request per slug)')
    for s in sys.argv[1:]: sheet_prompt(s,spec[s])
    with ThreadPoolExecutor(2) as p: list(p.map(run,sys.argv[1:]))
