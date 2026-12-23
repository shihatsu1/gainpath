#!/usr/bin/env python3
"""Repair a cable-machine stack using pixels from the first aligned pose."""

import argparse
import json
import os
from pathlib import Path
from shutil import copy2
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageOps

from pilot import CANVAS, ROOT, read_rgb, save_animation, save_sheet, source_path


SEQUENCE = [f"f{i:02d}" for i in range(1, 13)]


def repair(frames, stack):
    left, right = stack["inner_x"][0]
    top, bottom = stack["clear_y"]
    guide = stack["guide_y"]
    fitting = stack["fitting_y"]
    split = stack["split"]
    bands = stack["inner_x"]
    fractions = stack["fractions"]
    max_lift = stack["max_lift"]
    if (
        len(bands) != len(frames) or len(fractions) != len(frames)
        or any(not 0 <= a < b <= CANVAS[0] for a, b in bands)
        or fractions[0] != 0 or fractions[6] != 1
        or any(not 0 <= fraction <= 1 for fraction in fractions)
        or not 0 <= guide < top <= fitting - max_lift <= fitting < bottom <= CANVAS[1]
        or len(split) < 2 or split[0][0] != left or split[-1][0] != right - 1
        or any(x >= nx for (x, _), (nx, _) in zip(split, split[1:]))
        or any(not fitting < y < bottom for _, y in split)
    ):
        raise ValueError("invalid stack geometry or lift fractions")

    first = frames[0]
    rods = first.crop((left, guide, right, guide + 1))
    plates = first.crop((left, fitting, right, bottom))
    upper = Image.new("L", plates.size)
    # Follow the plate seam across the perspective bend in the drawing.
    ImageDraw.Draw(upper).polygon(
        [(0, 0), (right - left - 1, 0)]
        + [(x - left, y - fitting - 1) for x, y in reversed(split)],
        fill=255,
    )
    for index, (frame, (a, b), fraction) in enumerate(zip(frames, bands, fractions)):
        if index == 0:
            yield frame
            continue
        width = b - a
        # Align horizontally to each tower opening, keeping every plate's height.
        block = plates.resize((width, plates.height), Image.Resampling.BICUBIC)
        moving = upper.resize(block.size, Image.Resampling.NEAREST)
        dy = round(max_lift * fraction)
        frame = frame.copy()
        frame.paste(rods.resize((width, bottom - top), Image.Resampling.BICUBIC), (a, top))
        frame.paste(block, (a, fitting), ImageOps.invert(moving))
        frame.paste(block, (a, fitting - dy), moving)
        if dy > 2:
            # Outline both cut faces like every other edge in the drawing.
            for shift in (0, dy):
                seam = [(a + (x - left) * width / (right - left), y - shift - (2 if shift else -1)) for x, y in split]
                ImageDraw.Draw(frame).line(seam, fill=(20, 20, 22), width=2)
        yield frame


def run(exercise):
    destination = ROOT / exercise["slug"] / "sheet"
    aligned = destination / "aligned"
    original = destination / "aligned_orig"
    names = [f"{pose}.png" for pose in SEQUENCE]
    aligned_times = {name: (aligned / name).stat().st_mtime_ns for name in names}
    original.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=destination) as temp:
        stage = Path(temp)
        for name in names:
            source = original / name
            # Our repaired PNGs keep the source mtime. Assemble writes new ones.
            if not source.exists() or aligned_times[name] > source.stat().st_mtime_ns:
                copy2(aligned / name, stage / name)
                (stage / name).replace(source)
        frames = [read_rgb(original / name) for name in names]
        if any(frame.size != CANVAS for frame in frames):
            raise ValueError(f"expected {CANVAS[0]}x{CANVAS[1]} aligned frames")
        poses = dict(zip(SEQUENCE, repair(frames, exercise["stack"])))
        frames = list(poses.values())

        (stage / "aligned").mkdir()
        (stage / "frames").mkdir()
        sprite = Image.new("RGB", (296 * len(frames), 444))
        for index, (name, frame) in enumerate(zip(names, frames)):
            output = stage / "aligned" / name
            frame.save(output)
            stamp = (original / name).stat().st_mtime_ns
            os.utime(output, ns=(stamp, stamp))
            copy2(output, stage / "frames" / name)
            sprite.paste(frame.resize((296, 444), Image.Resampling.LANCZOS), (296 * index, 0))
        sprite.save(stage / "sprite.webp", quality=80)
        save_animation(stage / "anim.webp", poses, SEQUENCE)
        save_sheet(stage / "sheet.jpg", read_rgb(source_path(exercise)), frames, SEQUENCE)

        files = [Path(name) for name in ("sprite.webp", "anim.webp", "sheet.jpg")]
        files += [Path(folder) / name for folder in ("aligned", "frames") for name in names]
        metrics_path = destination / "metrics.json"
        metrics = json.loads(metrics_path.read_text(encoding="utf-8")) if metrics_path.exists() else {}
        metrics["sequence"] = SEQUENCE
        metrics["file_sizes"] = {path.as_posix(): (stage / path).stat().st_size for path in files}
        (stage / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
        (destination / "frames").mkdir(exist_ok=True)
        for path in [*files, Path("metrics.json")]:
            (stage / path).replace(destination / path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slug")
    args = parser.parse_args()
    exercises = json.loads(Path(__file__).with_name("spec.json").read_text(encoding="utf-8"))["exercises"]
    for exercise in exercises:
        if exercise["slug"] == args.slug and "stack" in exercise:
            run(exercise)
            print(f"Repaired {args.slug} sheet")
            return
    parser.error(f"no stack spec for {args.slug!r}")


if __name__ == "__main__":
    main()
