#!/usr/bin/env python3
"""Fix the 12 cells of a raw sheet before assembly; the input is kept as sheet.cellfix.orig.png.

cellfix.py <slug> [...] --align            move each cell so its feet or bench base match cell 1
cellfix.py <slug> [...] --shrink 0.92      draw each cell smaller about its lower centre (cut weights, feet)

cellfix.py <slug> --grow 7:30 --shrink 0.9  cell 7 also takes 30 px drawn across its left cut into cell 6

Every run starts from the kept input, so pass both flags together to get both. Run assemble afterwards.
"""
import argparse
import sys

import numpy as np
from PIL import Image

sys.dont_write_bytecode = True
from align_keys import best_shift, gray  # noqa: E402
from regrid import ROOT, flatten  # noqa: E402

TRIM = 4  # drawn cell borders


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slugs", nargs="+")
    parser.add_argument("--align", action="store_true")
    parser.add_argument("--shrink", type=float)
    parser.add_argument("--grow", action="append", default=[], metavar="CELL:PX")
    args = parser.parse_args()
    grow = {int(c) - 1: int(px) for c, px in (g.split(":") for g in args.grow)}
    for slug in args.slugs:
        path = ROOT / slug / "sheet12" / "sheet.png"
        original = path.with_name("sheet.cellfix.orig.png")
        if not original.exists():
            original.write_bytes(path.read_bytes())
        image = flatten(Image.open(original))
        paper = image.getpixel((12, 12))
        width, height = image.width // 4, image.height // 3
        out = Image.new("RGB", image.size, paper)
        reference = None
        for index in range(12):
            x, y = index % 4 * width, index // 4 * height
            extra = max(grow.values(), default=0)
            cell = Image.new("RGB", (width + extra, height), paper)
            left = grow.get(index, 0)
            piece = image.crop((x + TRIM - left, y + TRIM, x + width - TRIM, y + height - TRIM))
            cell.paste(piece, (extra + TRIM - left, TRIM))
            if index + 1 in grow and index % 4 < 3:
                # What the next cell takes back must not stay behind in this one.
                cut = extra + width - grow[index + 1]
                cell.paste(paper, (cut, 0, width + extra, height))
            if extra:
                cell = cell.resize((width, height), Image.Resampling.LANCZOS)
            dx = dy = 0
            if args.align:
                current = gray(cell)
                if reference is None:
                    reference = current
                    ys = np.flatnonzero((reference < 100).sum(axis=1) > 3)
                    top = int(ys[-1] - (ys[-1] - ys[0]) * 0.22)
                else:
                    dx, dy = best_shift(reference, current, top)
            moved = Image.new("RGB", cell.size, paper)
            moved.paste(cell, (dx, dy))
            if args.shrink:
                small = moved.resize((round(width * args.shrink), round(height * args.shrink)),
                                     Image.Resampling.LANCZOS)
                moved = Image.new("RGB", cell.size, paper)
                moved.paste(small, ((width - small.width) // 2, round((height - small.height) * 0.85)))
            out.paste(moved, (x, y))
            if dx or dy:
                print(slug, f"f{index + 1:02d}", "moved", (dx, dy))
        out.save(path)


if __name__ == "__main__":
    main()
