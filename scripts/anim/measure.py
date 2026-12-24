#!/usr/bin/env python3
"""usage: measure.py <slug>...: print frame-to-frame change and figure extent for assembled sheet demos.

jump: mean pixel change from each frame to the next, the last one back to f01.
top/bot/left/right: ink extent per sheet row; a spread between rows means the figure changes size or slides.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / ".gen/anim-pilot"

for slug in sys.argv[1:]:
    frames = [np.asarray(Image.open(ROOT / slug / "sheet/aligned" / f"f{i:02d}.png").convert("RGB"), dtype=np.int16)
              for i in range(1, 13)]
    jumps = [np.abs(frames[(i + 1) % 12] - frames[i]).max(axis=2).mean() for i in range(12)]
    boxes = []
    for frame in frames:
        ys, xs = np.nonzero(np.abs(frame - frame[4, 4]).max(axis=2) > 40)
        boxes.append((ys.min(), ys.max(), xs.min(), xs.max()))
    rows = [np.median(boxes[i:i + 4], axis=0).astype(int) for i in (0, 4, 8)]
    print(slug)
    print("  jump", " ".join(f"{j:.0f}" for j in jumps))
    print("  rows top/bot/left/right", " | ".join(" ".join(map(str, row)) for row in rows))
