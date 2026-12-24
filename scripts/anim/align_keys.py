"""Shift keys B and C so the planted feet (or bench base) sit where they do in key A.

Usage: python3 scripts/anim/align_keys.py <slug> [...]
Translation only. The first run keeps <key>.orig.png and later runs start from it.
"""
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / ".gen/anim-pilot"
SPAN = 90


def low_part(gray, top):
    return gray[top:]


def best_shift(ref, img, top):
    """Return (dx, dy) to apply to img so its lower part matches ref."""
    def score(dx, dy, step):
        moved = np.roll(img, (dy, dx), axis=(0, 1))
        return np.minimum(np.abs(moved[top::step, ::step] - ref[top::step, ::step]), 80).mean()

    coarse = min((score(dx, dy, 4), dx, dy) for dx in range(-SPAN, SPAN + 1, 4) for dy in range(-SPAN, SPAN + 1, 4))
    _, x, y = coarse
    return min((score(dx, dy, 2), dx, dy) for dx in range(x - 4, x + 5) for dy in range(y - 4, y + 5))[1:]


def gray(image):
    return np.asarray(image.convert("L"), dtype=np.float32)


def main(slug):
    keys = ROOT / slug / "keys"
    images = {}
    for name in "ABC":
        path, orig = keys / f"{name}.png", keys / f"{name}.orig.png"
        if path.exists():
            if not orig.exists():
                shutil.copy(path, orig)
            images[name] = Image.open(orig).convert("RGB")
    ga = gray(images["A"])
    ys = np.flatnonzero((ga < 100).sum(axis=1) > 3)
    top = int(ys[-1] - (ys[-1] - ys[0]) * 0.22)
    shifts = {n: (0, 0) if n == "A" else best_shift(ga, gray(i), top) for n, i in images.items()}
    # A best shift at the edge of the search means no match was found: leave that key where it is.
    shifts = {n: (0, 0) if max(abs(x), abs(y)) >= SPAN else (x, y) for n, (x, y) in shifts.items()}
    # Share the sideways move between all keys so no single key loses a weight.
    xs = [dx for dx, _ in shifts.values()]
    middle = (max(xs) + min(xs)) // 2
    for name, image in images.items():
        dx, dy = shifts[name][0] - middle, shifts[name][1]
        out = Image.new("RGB", image.size, image.getpixel((2, 2)))
        out.paste(image, (dx, dy))
        dark = gray(image) < 100
        h, w = dark.shape
        kept = dark[max(0, -dy):h - max(0, dy), max(0, -dx):w - max(0, dx)].sum()
        out.save(keys / f"{name}.png")
        print(slug, name, "shift", (dx, dy), "dark pixels lost", int(dark.sum() - kept))


if __name__ == "__main__":
    if not sys.argv[1:]:
        sys.exit(__doc__)
    for s in sys.argv[1:]:
        main(s)
