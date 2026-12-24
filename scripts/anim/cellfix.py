#!/usr/bin/env python3
"""Fix the 12 cells of a raw sheet before assembly; the input is kept as sheet.cellfix.orig.png.

cellfix.py <slug> [...] --align            move each cell so its feet or bench base match cell 1
cellfix.py <slug> [...] --shrink 0.92      draw each cell smaller about its lower centre (cut weights, feet)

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
    args = parser.parse_args()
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
            cell = Image.new("RGB", (width, height), paper)
            cell.paste(image.crop((x + TRIM, y + TRIM, x + width - TRIM, y + height - TRIM)), (TRIM, TRIM))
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
