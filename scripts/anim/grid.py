from PIL import Image, ImageDraw
from pathlib import Path
import sys
R=Path("/Volumes/EngrJed SSD/03 Projects/GainPath/scripts/.gen/anim-pilot")
for s in sys.argv[1:]:
    g=Image.new('RGB',(1776,1776*0+2*888),'white')
    g=Image.new('RGB',(6*296,2*444),'white')
    for i in range(12):
        im=Image.open(R/s/'sheet/aligned'/f'f{i+1:02d}.png').convert('RGB').resize((296,444))
        g.paste(im,(i%6*296,i//6*444)); ImageDraw.Draw(g).text((i%6*296+4,i//6*444+4),f'f{i+1:02d}',fill='black')
    g.save(Path(sys.argv[0]).parent/f'{s}.jpg',quality=92)
