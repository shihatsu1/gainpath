#!/usr/bin/env python3
"""usage: fixrows.py <slug>...: for sheets drawn with grid lines at unequal heights, erase the lines and cut there.

Keeps the untouched sheet as sheet12/sheet.pristine.png and always starts from it. Run assemble afterwards. Slugs without such lines are skipped.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.dont_write_bytecode = True
from regrid import ROOT, flatten  # noqa: E402


def lines(image):
    gray = np.asarray(image.convert("L"), dtype=int)
    ys = np.flatnonzero((np.abs(gray - gray[12, 12]) > 12).mean(axis=1) > .9)
    groups = np.split(ys, np.flatnonzero(np.diff(ys) > 1) + 1)
    return [int(group.mean()) for group in groups if group.size and 200 < group.mean() < image.height - 40]


for slug in sys.argv[1:]:
    path = ROOT / slug / "sheet12" / "sheet.png"
    original = path.with_name("sheet.orig.png")
    pristine = path.with_name("sheet.pristine.png")
    if not pristine.exists():
        pristine.write_bytes((original if original.exists() else path).read_bytes())
    image = flatten(Image.open(pristine))
    found = lines(image)
    # Real grid lines are one row apart; anything else is a bench, a mat or a shadow.
    third = image.height / 3
    if len(found) < 2 or not all(abs(gap - third) < third * .1 for gap in (found[0], found[1] - found[0])):
        continue
    if max(abs(y - third * (i + 1)) for i, y in enumerate(found[:2])) <= 4:
        continue
    step = found[1] - found[0]
    edges = [0, found[0], found[1], found[2] if len(found) > 2 else min(image.height, found[1] + step)]
    draw = ImageDraw.Draw(image)
    for y in found:
        draw.rectangle((0, y - 4, image.width, y + 4), fill=image.getpixel((12, 12)))
    image.save(original)
    subprocess.run([sys.executable, str(Path(__file__).with_name("regrid.py")), slug, "--rows",
                    ",".join(map(str, edges))], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"recut {slug} at {edges}")
