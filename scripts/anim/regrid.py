#!/usr/bin/env python3
"""Repair a raw 12-pose sheet before assembly. The untouched sheet is kept as sheet.orig.png.

regrid.py <slug> --rows 0,397,798,1254    rows the image service drew unevenly become equal rows
regrid.py <slug> --clean 175              soft glow connected to a cell edge becomes plain background
"""
import argparse
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / ".gen/anim-pilot"


def flatten(image):
    """Composite transparency over paper, as pilot.py does."""
    if image.mode == "RGB":
        return image
    image = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", image.size, (242, 242, 242, 255)), image).convert("RGB")


def find_rows(image):
    """Top, the drawn grid lines and the bottom, from full width lines that differ from the paper."""
    gray = image.convert("L")
    paper = gray.getpixel((12, 12))
    mask = gray.point(lambda v: 255 if abs(v - paper) > 12 else 0)
    share = list(mask.resize((1, gray.height), Image.Resampling.BOX).getdata())
    edges = [0]
    for y, value in enumerate(share):
        if value > 230 and 200 < y < gray.height - 60 and y - edges[-1] > 200:
            edges.append(y)
    height = sorted(b - a for a, b in zip(edges, edges[1:]))
    if len(edges) == 4:
        # A fourth line closes the third row; anything below it is blank paper.
        return edges
    if len(edges) == 3:
        return edges + [min(gray.height, edges[-1] + max(height))]
    raise SystemExit(f"could not find the grid lines: {edges}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slug")
    parser.add_argument("--rows", help="four y positions: top, two grid lines, bottom")
    parser.add_argument("--clean", type=int, help="lowest channel value that counts as glow")
    args = parser.parse_args()
    path = ROOT / args.slug / "sheet12" / "sheet.png"
    original = path.with_name("sheet.orig.png")
    if not original.exists():
        original.write_bytes(path.read_bytes())
    image = flatten(Image.open(original))
    paper = image.getpixel((12, 12))
    if args.rows:
        edges = find_rows(image) if args.rows == "auto" else [int(value) for value in args.rows.split(",")]
        spans = list(zip(edges, edges[1:]))
        height = max(bottom - top for top, bottom in spans)
        grid = Image.new("RGB", (image.width, height * len(spans)), paper)
        for row, (top, bottom) in enumerate(spans):
            grid.paste(image.crop((0, top + 2, image.width, bottom - 2)), (0, row * height + 2))
            ImageDraw.Draw(grid).line((0, row * height, image.width, row * height), fill=(160, 160, 160), width=3)
        for column in range(1, 4):
            x = round(image.width * column / 4)
            ImageDraw.Draw(grid).line((x, 0, x, grid.height), fill=(160, 160, 160), width=3)
        image = grid
    if args.clean:
        width, height = image.width // 4, image.height // 3
        for row in range(3):
            for column in range(4):
                box = (column * width + 6, row * height + 6, (column + 1) * width - 6, (row + 1) * height - 6)
                cell = image.crop(box)
                red, green, blue = cell.split()
                light = ImageChops.darker(ImageChops.darker(red, green), blue).point(
                    lambda v: 255 if v > args.clean else 0)
                # A one pixel frame joins every light area that reaches an edge.
                framed = Image.new("L", (cell.width + 2, cell.height + 2), 255)
                framed.paste(light, (1, 1))
                ImageDraw.floodfill(framed, (0, 0), 128)
                outside = framed.crop((1, 1, cell.width + 1, cell.height + 1)).point(lambda v: 255 if v == 128 else 0)
                cell.paste((244, 244, 244), mask=outside)
                image.paste(cell, box[:2])
    image.save(path)
    print(f"Repaired {args.slug} sheet {image.size}")


if __name__ == "__main__":
    main()
