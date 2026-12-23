#!/usr/bin/env python3
"""Prepare, generate, assemble, check and review the GainPath animation pilot."""

import argparse
import csv
from dataclasses import dataclass
from html import escape
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shlex
import signal
import struct
import subprocess
import sys
from tempfile import TemporaryFile
from time import sleep

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


REPO = Path(__file__).resolve().parents[2]
ROOT = REPO / "scripts/.gen/anim-pilot"
RIFE = REPO / "scripts/.gen/tools/rife/app/rife-ncnn-vulkan-20221029-macos"
CANVAS = (592, 888)
METHODS = ("frames", "strips", "rife", "sheet")
SCALE_STEP = .005
SCALE_STEPS = 12
MAX_SHIFT = 40
SHEET_SCALE_STEPS = 64
SHEET_MAX_SHIFT = 96
LIMIT_OR_AUTH = re.compile(
    r"\b(?:401|403|429)\b|(?:usage|rate|quota)[ _-]?(?:limit|cap)|quota|"
    r"too many requests|unauthori[sz]ed|forbidden|auth(?:entication|orization)? (?:failed|required|error)|"
    r"\b(?:sign|log)[ -]?in\b|not (?:authenticated|logged in)|"
    r"(?:invalid|expired|missing)[ _-](?:api[ _-]?key|credentials|(?:access[ _-])?token)",
    re.IGNORECASE,
)


def read_rgb(path):
    with Image.open(path) as image:
        if image.mode == "RGBA":
            # Some sheets come back with a transparent backdrop; give them the pictures' grey.
            return Image.alpha_composite(Image.new("RGBA", image.size, (242, 242, 242, 255)), image).convert("RGB")
        return image.convert("RGB")


def source_path(exercise):
    return REPO / "images/exercises" / (exercise["slug"] + ".webp")


def background(image):
    pixels = np.asarray(image)
    samples = pixels[:max(1, image.height // 20)]
    return tuple(map(int, np.rint(np.median(samples, axis=(0, 1)))))


def normalize_background(image, color, source=None):
    """Recolour every near-background pixel, including gaps enclosed by the figure or equipment."""
    source = background(image) if source is None else source
    pixels = np.array(image)
    pixels[np.abs(pixels.astype(np.int16) - source).max(axis=2) <= 10] = color
    return Image.fromarray(pixels)


def pin_offset(frame, first, box):
    """Shift that puts the planted part inside box (x0,y0,x1,y1) back where it is in the first frame."""
    x0, y0, x1, y1 = box
    target = np.asarray(first.convert("L").crop(box), dtype=np.float32)
    gray = frame.convert("L")
    return min(((dx, dy) for dx in range(-70, 71) for dy in range(-8, 9)),
               key=lambda d: np.abs(np.asarray(gray.crop((x0 - d[0], y0 - d[1], x1 - d[0], y1 - d[1])),
                                               dtype=np.float32) - target).mean())


def prepare(exercise, crop_box, folder):
    strip = read_rgb(source_path(exercise))
    panels = []
    for span in crop_box.split(";"):
        left, right = map(int, span.split("-"))
        if not 0 <= left < right <= strip.width:
            raise ValueError(f"invalid panel crop {span!r}")
        panel = strip.crop((left, 0, right, strip.height))
        color = background(panel)
        # The manifest excludes each measured gutter. WebP ringing or part of a
        # divider sometimes extends a few columns into the remaining panel.
        pixels = np.asarray(panel, dtype=np.int16)
        line = (np.max(np.abs(pixels - color), axis=2) > 6).mean(axis=0) >= .75
        left_lines = np.flatnonzero(line[:8])
        right_lines = np.flatnonzero(line[::-1][:8])
        left = int(left_lines[-1] + 1) if left_lines.size else 0
        right = panel.width - int(right_lines[-1] + 1) if right_lines.size else panel.width
        panel = panel.crop((left, 0, right, panel.height))
        if panel.width > CANVAS[0]:
            height = round(panel.height * CANVAS[0] / panel.width)
            panel = panel.resize((CANVAS[0], height), Image.Resampling.LANCZOS)
        if panel.height > CANVAS[1]:
            raise ValueError(f"panel height {panel.height} exceeds canvas height")
        canvas = Image.new("RGB", CANVAS, color)
        canvas.paste(panel, ((canvas.width - panel.width) // 2, (canvas.height - panel.height) // 2))
        panels.append(canvas)
    if len(panels) != 3:
        raise ValueError(f"expected three panel crops, got {len(panels)}")
    keys = folder / "keys"
    keys.mkdir(parents=True, exist_ok=True)
    color = background(panels[exercise["keys"]["A"] - 1])
    poses = {key: normalize_background(panels[panel - 1], color)
             for key, panel in exercise["keys"].items()}
    reference = poses["A"]
    offsets = {"A": {"scale": 1.0, "dx": 0, "dy": 0, "static_residual": 0.0}}
    for key, frame in poses.items():
        if key != "A":
            mask = static_mask(reference, frame)
            # Include the area immediately around agreeing edges so that the
            # original overlap does not force the fit toward the identity.
            support = np.asarray(Image.fromarray(mask).filter(ImageFilter.MaxFilter(7)))
            frame, fit = align(frame, reference, support, robust=True)
            frame = normalize_background(frame, color, source=color)
            offsets[key] = {**fit, "mask": mask_stats(mask)}
        frame.save(keys / f"{key}.png")
    (keys / "offsets.json").write_text(json.dumps(offsets, indent=2) + "\n", encoding="utf-8")


def fractions(pair):
    between = pair["between"]
    return [(pose, index / (len(between) + 1)) for index, pose in enumerate(between, 1)]


def grid(pair):
    cells = len(pair["between"]) + 2
    if cells not in (4, 6):
        raise ValueError(f"unsupported strip size: {cells} cells")
    return cells // 2, 2


@dataclass
class Job:
    command: list
    refs: tuple
    output: Path


def jobs(exercise, folder, method):
    instructions = (
        "Image 1 is the start and Image 2 is the end of one movement by the same man with the same camera."
    )
    invariants = (
        "Keep identical camera, framing, scale, static equipment position, art style, outfit, face, "
        "and plain background. Exactly two arms and two legs per pose. "
        "No motion blur, ghost limbs, text, numbers, or borders."
    )
    raw = folder / method / "raw"
    for pair in exercise["pairs"]:
        start, end = pair["from"], pair["to"]
        refs = (folder / "keys" / f"{start}.png", folder / "keys" / f"{end}.png")
        if method == "rife":
            for pose, fraction in fractions(pair):
                output = raw / f"{pose}.png"
                command = [str(RIFE / "rife-ncnn-vulkan"), "-m", str(RIFE / "rife-v4.6"),
                           "-0", str(refs[0]), "-1", str(refs[1]), "-s", str(fraction), "-o", str(output)]
                yield Job(command, refs, output)
            continue
        motion = f"{pair['move']} {exercise['constant']}"
        if method == "frames":
            poses = [
                (pose, "2:3", f"Draw a single pose exactly {fraction * 100:.10g}% of the way "
                              "from Image 1 to Image 2.")
                for pose, fraction in fractions(pair)
            ]
        else:
            cols, rows = grid(pair)
            poses = [(start + end, "2:3" if cols == 2 else "1:1",
                      f"Draw a {cols}-column by {rows}-row grid of {cols * rows} poses. "
                      "Read left to right, then top to bottom. Cell 1 equals Image 1, the last cell equals "
                      "Image 2, and the middle poses are evenly spaced. The cells have equal size and "
                      "the figure and static equipment occupy the exact same place and scale in each cell.")]
        for pose, aspect, request in poses:
            output = raw / f"{pose}.png"
            prompt = f"{instructions} {request} {motion} {invariants}"
            command = ["codex-imagegen-mcp", "generate", prompt, "-i", str(refs[0]), "-i", str(refs[1]),
                       "-a", aspect, "-o", str(output)]
            yield Job(command, refs, output)


def kill_job(process, sig):
    try:
        os.killpg(process.pid, sig)
    except ProcessLookupError:
        pass


def run_jobs(pending, dry_run, parallel):
    pending = [job for job in pending if not job.output.exists()]
    if dry_run:
        for job in pending:
            print(shlex.join(job.command))
        return 0
    for job in pending:
        for ref in job.refs:
            if not ref.is_file():
                raise ValueError(f"missing key {ref}; run prep first")
    remaining = iter(pending)
    running = {}
    failed = False
    exhausted = False
    try:
        while running or not exhausted:
            for process, (job, log) in list(running.items()):
                status = process.poll()
                if status is None:
                    continue
                log.seek(0)
                output = log.read().decode(errors="replace").strip()
                log.close()
                del running[process]
                if LIMIT_OR_AUTH.search(output) and (status or not job.output.is_file()):
                    print(f"Stopped on usage limit or authentication error for {job.output}: {output}",
                          file=sys.stderr)
                    return 1
                if status:
                    job.output.unlink(missing_ok=True)  # it did not exist before this job
                if status or not job.output.is_file():
                    print(f"Failed {job.output} (exit {status}): {output or 'no output written'}",
                          file=sys.stderr)
                    failed = True
            while len(running) < parallel and not exhausted:
                job = next(remaining, None)
                if job is None:
                    exhausted = True
                    break
                if job.output.exists():
                    continue
                job.output.parent.mkdir(parents=True, exist_ok=True)
                log = TemporaryFile()
                try:
                    process = subprocess.Popen(job.command, stdout=log, stderr=subprocess.STDOUT,
                                               start_new_session=True)
                except BaseException:
                    log.close()
                    raise
                running[process] = (job, log)
            if running:
                sleep(.05)
    finally:
        for process in running:
            kill_job(process, signal.SIGTERM)
        for process, (_, log) in running.items():
            try:
                process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                kill_job(process, signal.SIGKILL)
                process.wait()
            finally:
                log.close()
    return int(failed)


def grid_spans(pixels, cells):
    """Find narrow, contrasting full-length gutters near the equal-cell cuts."""
    size = pixels.shape[1]
    starts = [0]
    ends = []
    margin = max(3, round(size * .015))
    scan = pixels[::max(1, len(pixels) // 300)].astype(np.int16)
    for cell in range(1, cells):
        cut = round(size * cell / cells)
        band = scan[:, cut - margin:cut + margin]
        before = scan[:, cut - 2 * margin:cut - margin]
        after = scan[:, cut + margin:cut + 2 * margin]
        left = np.median(before, axis=1)[:, None, :]
        right = np.median(after, axis=1)[:, None, :]
        contrast = np.minimum(np.abs(band - left).max(axis=2), np.abs(band - right).max(axis=2))
        gutter = np.flatnonzero((contrast > 10).mean(axis=0) >= .85)
        runs = np.split(gutter, np.flatnonzero(np.diff(gutter) > 1) + 1)
        runs = [run for run in runs if run.size]
        if runs:
            run = min(runs, key=lambda items: abs(items.mean() - margin + .5))
            ends.append(cut - margin + int(run[0]))
            starts.append(cut - margin + int(run[-1]) + 1)
        else:
            ends.append(cut)
            starts.append(cut)
    return list(zip(starts, ends + [size]))


def strip_cells(image, cols, rows):
    pixels = np.asarray(image)
    xs = grid_spans(pixels, cols)
    ys = grid_spans(pixels.swapaxes(0, 1), rows)
    cells = []
    for top, bottom in ys:
        for left, right in xs:
            inset_x = round((right - left) * .015)
            inset_y = round((bottom - top) * .015)
            cells.append(image.crop((left + inset_x, top + inset_y, right - inset_x, bottom - inset_y)))
    return cells


def canvas_padding(width, height):
    units = max((width + 1) // 2, (height + 2) // 3)
    return 2 * units, 3 * units


def fit_canvas(image, color, padded_size):
    image = normalize_background(image, color)
    if image.size != padded_size:
        padded = Image.new("RGB", padded_size, color)
        padded.paste(image, ((padded.width - image.width) // 2, (padded.height - image.height) // 2))
        image = padded
    return image.resize(CANVAS, Image.Resampling.LANCZOS)


def static_mask(start, *others):
    a = np.asarray(start, dtype=np.int16)
    shared = np.abs(a - background(start)).max(axis=2) >= 24
    low = high = a
    for image in others:
        b = np.asarray(image, dtype=np.int16)
        shared &= np.abs(b - background(image)).max(axis=2) >= 24
        low = np.minimum(low, b)
        high = np.maximum(high, b)
    shared &= (high - low).max(axis=2) <= 14
    # Prefer shared edges over large patches of flat color. Static parts of the
    # person also supply anchors when the exercise has no stationary equipment.
    edges = np.zeros(shared.shape, dtype=bool)
    for axis in (0, 1):
        contrast = np.abs(np.diff(a, axis=axis)).max(axis=2) >= 14
        if axis == 0:
            edges[:-1] |= contrast
            edges[1:] |= contrast
        else:
            edges[:, :-1] |= contrast
            edges[:, 1:] |= contrast
    shared[:8] = shared[-8:] = False
    shared[:, :8] = shared[:, -8:] = False
    edge_mask = shared & edges
    return edge_mask if edge_mask.sum() >= 64 else shared


def mask_stats(mask):
    y, x = np.nonzero(mask)
    _, counts = np.unique(np.column_stack((x // 64, y // 64)), axis=0, return_counts=True)
    tiles = int((counts >= 16).sum())
    # Thin accidental overlaps can span a large bounding box. Require
    # a useful number of samples in several regions before trusting the fit.
    return {"pixels": len(x), "tiles": tiles, "weak": len(x) < 1000 or tiles < 8}


def apply_registration(frame, color, scale, dx, dy):
    width, height = frame.size
    inverse = (1 / scale, 0, width / 2 - (width / 2 + dx) / scale,
               0, 1 / scale, height / 2 - (height / 2 + dy) / scale)
    return frame.transform(frame.size, Image.Transform.AFFINE, inverse,
                           Image.Resampling.BILINEAR, fillcolor=color)


def align(frame, key, mask, *, robust=False, scale_steps=SCALE_STEPS, max_shift=MAX_SHIFT,
          search_stride=1):
    width, height = key.size
    color = background(key)
    cy, cx = (height - 1) / 2, (width - 1) / 2
    y, x = np.nonzero(mask)
    if not len(x):
        return frame, {"scale": 1, "dx": 0, "dy": 0, "static_residual": None}

    source = np.asarray(frame, dtype=np.float32)
    target = np.asarray(key, dtype=np.float32)
    if np.array_equal(source[mask], target[mask]):
        return frame, {"scale": 1.0, "dx": 0, "dy": 0, "static_residual": 0.0}
    # The extra one-pixel ring supplies the matte for interpolation.
    padded = np.empty((height + 2, width + 2, 3), dtype=np.float32)
    padded[:] = color
    padded[1:-1, 1:-1] = source
    def scorer(count, bilinear):
        sample = np.linspace(0, len(x) - 1, min(count, len(x)), dtype=int)
        sx, sy = x[sample] - cx, y[sample] - cy
        expected = target[y[sample], x[sample]]

        def score(candidate):
            step, dx, dy = candidate
            scale = 1 + step * SCALE_STEP
            px = np.clip((sx - dx) / scale + cx + 1, 0, width + 1)
            py = np.clip((sy - dy) / scale + cy + 1, 0, height + 1)
            if bilinear:
                ix = np.minimum(px.astype(int), width)
                iy = np.minimum(py.astype(int), height)
                fx, fy = (px - ix)[:, None], (py - iy)[:, None]
                top = padded[iy, ix] * (1 - fx) + padded[iy, ix + 1] * fx
                bottom = padded[iy + 1, ix] * (1 - fx) + padded[iy + 1, ix + 1] * fx
                values = top * (1 - fy) + bottom * fy
            else:
                values = padded[np.rint(py).astype(int), np.rint(px).astype(int)]
            error = np.abs(values - expected)
            if robust:
                # Moving contours can intersect an otherwise static patch.
                error = np.minimum(error, 32)
            return (error.mean(), abs(step) + abs(dx) + abs(dy))

        return score

    coarse_score = scorer(768, False)
    middle_score = scorer(2048, True)
    fine_score = scorer(4096, True)

    def nearby(candidate, radius, stride):
        step, dx, dy = candidate
        return ((step, dx + sx, dy + sy) for sx in range(-radius, radius + 1, stride)
                for sy in range(-radius, radius + 1, stride)
                if abs(dx + sx) <= max_shift and abs(dy + sy) <= max_shift)

    # Refine translation at every scale. Nearby scales can otherwise crowd out
    # the correct one by compensating for translation on the coarser grid.
    def best_at_scale(step, centers, radius, stride):
        candidates = {candidate for center in centers
                      for candidate in nearby((step, *center[1:]), radius, stride)}
        coarse = sorted(sorted(candidates), key=coarse_score)[:3]
        middle = {candidate for center in coarse for candidate in nearby(center, 4, 2)}
        finalists = sorted(sorted(middle), key=middle_score)[:3]
        fine = {candidate for center in finalists for candidate in nearby(center, 2, 1)}
        return min(sorted(fine), key=fine_score)

    full_score = scorer(len(x), True)
    best = [best_at_scale(step, [(step, 0, 0)], max_shift, 4 * search_stride)
            for step in range(-scale_steps, scale_steps + 1, search_stride)]
    if search_stride > 1:
        # The sheet fit spans a wider range. Refine around the leading coarse
        # fits without paying for a full translation grid at every scale.
        coarse_best = sorted(best, key=full_score)[:3]
        for center in coarse_best:
            for step in range(center[0] - search_stride + 1, center[0] + search_stride):
                if step != center[0] and abs(step) <= scale_steps:
                    best.append(best_at_scale(step, [center], 8, 4))
    step, dx, dy = min(best, key=full_score)
    # Refine below the integer translation and coarse scale grid.
    local = ((step + ds, dx + sx, dy + sy) for ds in (-.5, -.25, 0, .25, .5)
             for sx in (-.5, -.25, 0, .25, .5) for sy in (-.5, -.25, 0, .25, .5)
             if abs(step + ds) <= scale_steps
             and abs(dx + sx) <= max_shift and abs(dy + sy) <= max_shift)
    step, dx, dy = min(local, key=full_score)
    scale = round(1 + step * SCALE_STEP, 5)
    aligned = apply_registration(frame, color, scale, dx, dy)
    residual = np.abs(np.asarray(aligned, dtype=np.float32)[mask] - target[mask]).mean()
    return aligned, {"scale": scale, "dx": dx, "dy": dy, "static_residual": float(residual)}


def webp_chunk(tag, data):
    return struct.pack("<4sI", tag, len(data)) + data + b"\0" * (len(data) % 2)


def u24(value):
    return value.to_bytes(3, "little")


def save_animation(path, poses, sequence):
    # Pillow's animation encoder can coalesce duplicate poses. Mux full-canvas
    # lossless frames with explicit durations and the WebP no-blend flag.
    width, height = CANVAS
    size = u24(width - 1) + u24(height - 1)
    chunks = [webp_chunk(b"VP8X", b"\x02\0\0\0" + size), webp_chunk(b"ANIM", b"\0" * 6)]
    header = b"\0" * 6 + size + u24(200) + b"\x02"
    encoded = {}
    for pose in sequence:
        if pose not in encoded:
            with BytesIO() as image:
                poses[pose].save(image, format="WEBP", lossless=True)
                frame = image.getvalue()[12:]
                if not frame.startswith(b"VP8L"):
                    raise ValueError("expected a lossless WebP frame")
                encoded[pose] = webp_chunk(b"ANMF", header + frame)
        chunks.append(encoded[pose])
    with path.open("wb") as output:
        output.write(struct.pack("<4sI4s", b"RIFF", 4 + sum(map(len, chunks)), b"WEBP"))
        output.writelines(chunks)


def save_sheet(path, original, frames, sequence):
    cell_w, cell_h, label_h = 148, 222, 22
    width = cell_w * 6
    strip_h = round(width * original.height / original.width)
    sheet = Image.new("RGB", (width, strip_h + 2 * (cell_h + label_h)), "#151b18")
    sheet.paste(original.resize((width, strip_h), Image.Resampling.LANCZOS), (0, 0))
    draw = ImageDraw.Draw(sheet)
    for index, (frame, pose) in enumerate(zip(frames, sequence)):
        x, y = (index % 6) * cell_w, strip_h + (index // 6) * (cell_h + label_h)
        sheet.paste(frame.resize((cell_w, cell_h), Image.Resampling.LANCZOS), (x, y))
        name = f"f{index + 1:02d}"
        draw.text((x + 7, y + cell_h + 4), name if pose == name else f"{name}  {pose}", fill="white")
    sheet.save(path, quality=90)


def assemble(exercise, folder, method):
    destination = folder / method
    inputs = ([folder / "sheet12" / "sheet.png"] if method == "sheet"
              else [job.output for job in jobs(exercise, folder, method)])
    missing = [path for path in inputs if not path.is_file()]
    if missing:
        print(f"Skip {exercise['slug']} {method}, missing {', '.join(path.name for path in missing)}")
        return
    keys = {key: read_rgb(folder / "keys" / f"{key}.png") for key in exercise["keys"]}
    color = background(keys["A"])
    aligned_dir, frames_dir = destination / "aligned", destination / "frames"
    aligned_dir.mkdir(parents=True, exist_ok=True)
    frames_dir.mkdir(parents=True, exist_ok=True)
    registration = {}
    metrics = {}
    if method == "sheet":
        cells = strip_cells(read_rgb(inputs[0]), 4, 3)
        metrics["native_cell_size"] = cells[0].size
        # A common padded size keeps the pixel scale identical even when
        # detected gutters or rounding leave slightly different cell sizes.
        padded_size = canvas_padding(max(cell.width for cell in cells), max(cell.height for cell in cells))
        unregistered = [fit_canvas(cell, color, padded_size) for cell in cells]
        reference = keys["A"]
        mask = static_mask(reference)
        if exercise.get("noalign"):
            # The fit to key A can push a tall figure off the canvas; keep the sheet's own framing.
            first, fit = unregistered[0], {"scale": 1.0, "dx": 0, "dy": 0, "static_residual": 0.0}
        else:
            first, fit = align(unregistered[0], reference, mask, robust=True,
                               scale_steps=SHEET_SCALE_STEPS, max_shift=SHEET_MAX_SHIFT, search_stride=4)
        registration["f01"] = fit
        transform = {name: fit[name] for name in ("scale", "dx", "dy")}
        aligned = [first] + [apply_registration(frame, color, **transform) for frame in unregistered[1:]]
        sequence = [f"f{index:02d}" for index in range(1, len(cells) + 1)]
        poses = {pose: normalize_background(frame, color, source=color)
                 for pose, frame in zip(sequence, aligned)}
        aligned_names = sequence
        if "stable" in exercise:
            # The whole drawing drifts between cells: lock each one to the static parts inside this box.
            x0, y0, x1, y1 = exercise["stable"]
            first = poses["f01"]
            box = np.zeros((CANVAS[1], CANVAS[0]), dtype=bool)
            box[y0:y1, x0:x1] = True
            ink = np.abs(np.asarray(first, dtype=np.int16) - color).max(axis=2) >= 24
            for pose in sequence[1:]:
                poses[pose] = normalize_background(
                    align(poses[pose], first, box & ink, robust=True, scale_steps=SHEET_SCALE_STEPS,
                          max_shift=SHEET_MAX_SHIFT, search_stride=4)[0], color, source=color)
        if "pin" in exercise:
            # Planted feet must not slide; the generator re-centres the man in each cell.
            offsets = {}
            for pose in sequence[1:]:
                dx, dy = pin_offset(poses[pose], poses["f01"], tuple(exercise["pin"]))
                poses[pose] = poses[pose].transform(CANVAS, Image.Transform.AFFINE, (1, 0, -dx, 0, 1, -dy),
                                                    fillcolor=color)
                offsets[pose] = (dx, dy)
            metrics["pin_offsets"] = offsets
        for pose, clean, box in exercise.get("patch", []):
            # Frames are locked, so a stray mark is covered with the same area of a clean pose.
            poses[pose].paste(poses[clean].crop(tuple(box)), tuple(box[:2]))
    else:
        poses = keys.copy()
        raw = destination / "raw"
        for pair in exercise["pairs"]:
            start, end = pair["from"], pair["to"]
            mask = static_mask(keys[start], keys[end])
            if method == "strips":
                cells = strip_cells(read_rgb(raw / f"{start}{end}.png"), *grid(pair))[1:-1]
            else:
                cells = [read_rgb(raw / f"{pose}.png") for pose in pair["between"]]
            for pose, image in zip(pair["between"], cells):
                frame = fit_canvas(image, color, canvas_padding(*image.size))
                aligned, registration[pose] = align(frame, keys[start], mask)
                poses[pose] = normalize_background(aligned, color, source=color)
        sequence = exercise["sequence"]
        aligned_names = registration

    for pose in aligned_names:
        poses[pose].save(aligned_dir / f"{pose}.png")
    frames = [poses[pose] for pose in sequence]
    sprite = Image.new("RGB", (296 * len(frames), 444))
    for index, frame in enumerate(frames):
        frame.save(frames_dir / f"f{index + 1:02d}.png")
        sprite.paste(frame.resize((296, 444), Image.Resampling.LANCZOS), (296 * index, 0))
    sprite.save(destination / "sprite.webp", quality=80)
    save_animation(destination / "anim.webp", poses, sequence)
    save_sheet(destination / "sheet.jpg", read_rgb(source_path(exercise)), frames, sequence)

    files = [destination / name for name in ("sprite.webp", "anim.webp", "sheet.jpg")]
    files += [aligned_dir / f"{pose}.png" for pose in aligned_names]
    files += [frames_dir / f"f{index:02d}.png" for index in range(1, len(frames) + 1)]
    metrics.update({
        "registration": registration,
        "sequence": sequence,
        "file_sizes": {path.relative_to(destination).as_posix(): path.stat().st_size for path in files},
    })
    (destination / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    print(f"Assembled {exercise['slug']} {method}")
    if method == "sheet":
        width, height = metrics["native_cell_size"]
        print(f"{exercise['slug']} sheet native f01 cell {width}×{height}px after inset")


def check(exercise, folder, methods):
    destinations = [folder / method for method in methods]
    assembled = [destination for destination in destinations if (destination / "metrics.json").is_file()]
    if not assembled:
        return
    keys = {key: read_rgb(folder / "keys" / f"{key}.png") for key in exercise["keys"]}
    reference = keys.pop("A")
    mask = static_mask(reference, *keys.values())
    stats = mask_stats(mask)
    for destination in assembled:
        metrics = json.loads((destination / "metrics.json").read_text(encoding="utf-8"))
        names = [f"f{index + 1:02d}" for index in range(len(metrics["sequence"]))]
        frames = [read_rgb(destination / "frames" / f"{name}.png") for name in names]
        fits = {}
        # The return half of a loop often repeats exact frames.
        measured = {}
        for name, frame in zip(names, frames):
            pixels = frame.tobytes()
            if pixels not in measured:
                _, measured[pixels] = align(frame, reference, mask)
            fits[name] = measured[pixels]

        maxima = dict.fromkeys(("scale_delta", "dx", "dy"))
        if stats["pixels"]:
            maxima = {
                "scale_delta": round(max(abs(fit["scale"] - 1) for fit in fits.values()), 5),
                "dx": max(abs(fit["dx"]) for fit in fits.values()),
                "dy": max(abs(fit["dy"]) for fit in fits.values()),
            }
        at_limit = [name for name, fit in fits.items()
                    if round(abs(fit["scale"] - 1), 5) == SCALE_STEPS * SCALE_STEP
                    or max(abs(fit["dx"]), abs(fit["dy"])) == MAX_SHIFT]
        report = {"mask": stats, "frames": fits, "max_abs": maxima, "at_search_limit": at_limit}
        (destination / "jitter.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

        cell_w, cell_h, label_h = 222, 333, 22
        sheet = Image.new("RGB", (4 * cell_w, ((len(frames) + 3) // 4) * (cell_h + label_h)), "#151b18")
        draw = ImageDraw.Draw(sheet)
        for index, frame in enumerate(frames):
            following = (index + 1) % len(frames)
            x, y = (index % 4) * cell_w, (index // 4) * (cell_h + label_h)
            overlay = Image.blend(frame, frames[following], .5)
            sheet.paste(overlay.resize((cell_w, cell_h), Image.Resampling.LANCZOS), (x, y))
            draw.text((x + 7, y + cell_h + 4), f"{names[index]} -> {names[following]}", fill="white")
        sheet.save(destination / "diff.jpg", quality=90)

        summary = "unavailable"
        if stats["pixels"]:
            summary = (f"|scale−1|={maxima['scale_delta']:.5f} "
                       f"|dx|={maxima['dx']:.2f}px |dy|={maxima['dy']:.2f}px")
        notes = f"mask={stats['pixels']}px/{stats['tiles']} tiles"
        if stats["weak"]:
            notes += ", weak mask"
        if at_limit:
            notes += f", search limit on {', '.join(at_limit)}"
        print(f"{exercise['slug']} {destination.name} {summary} ({notes})")


def review(exercises, methods, root):
    sections = []
    for exercise in exercises:
        slug = exercise["slug"]
        original = escape(Path(os.path.relpath(source_path(exercise), root)).as_posix(), quote=True)
        cards = []
        for method in methods:
            relative = f"{slug}/{method}"
            folder = root / relative
            if not all((folder / name).is_file()
                       for name in ("metrics.json", "sprite.webp", "anim.webp", "sheet.jpg")):
                cards.append(f"<article><h3>{method}</h3><p>Pending assembly</p></article>")
                continue
            metrics = json.loads((folder / "metrics.json").read_text(encoding="utf-8"))
            residuals = [frame["static_residual"] for frame in metrics["registration"].values()
                         if frame["static_residual"] is not None]
            residual = f"{max(residuals):.2f}" if residuals else "Unavailable"
            sprite = metrics["file_sizes"]["sprite.webp"]
            path = escape(relative, quote=True)
            diagnostics = ""
            if (folder / "diff.jpg").is_file() and (folder / "jitter.json").is_file():
                diagnostics = (f' · <a href="{path}/diff.jpg">Onion skins</a>'
                               f' · <a href="{path}/jitter.json">Jitter</a>')
            native = ""
            if "native_cell_size" in metrics:
                width, height = metrics["native_cell_size"]
                native = f"<br>Native f01 cell {width}×{height}px after inset"
            cards.append(
                f'<article><h3>{method}</h3><img src="{path}/anim.webp" alt="{method} animation" '
                f'width="592" height="888" loading="lazy"><p><a href="{path}/sheet.jpg">Contact sheet</a>'
                f'{diagnostics}</p>'
                f'<p>Max residual {residual}<br>Sprite {sprite:,} bytes{native}</p></article>'
            )
        title = escape(slug.replace("-", " ").capitalize())
        sections.append(
            f'<section><h2>{title}</h2><img class="original" src="{original}" '
            f'alt="Original three-panel strip" loading="lazy"><div class="methods">{"".join(cards)}</div></section>'
        )
    html = """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>GainPath animation pilot</title>
<style>
:root{color-scheme:dark;background:#0c1512;color:#edf2ed;font:16px system-ui,sans-serif}
body{width:min(100% - 2rem,60rem);margin:2rem auto}
section{margin-block:2.5rem}h3{margin-top:0}a{color:#c6f24e}
img{display:block;width:100%;height:auto}.original{max-width:48rem}
.methods{display:grid;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column;gap:.75rem;margin-top:1rem}
article{background:#18241e;padding:.75rem;border-radius:.5rem;overflow-wrap:anywhere}
</style>
<main><h1>GainPath animation pilot</h1>
"""
    (root / "index.html").write_text(html + "\n".join(sections) + "\n</main>\n</html>\n", encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cmd", choices=("prep", "gen", "rife", "assemble", "check", "review"))
    parser.add_argument("--slug", help="limit work to one exercise")
    parser.add_argument("--batch", type=int, help="limit work to the spec entries of one batch")
    parser.add_argument("--method", choices=METHODS)
    parser.add_argument("--dry-run", action="store_true", help="print external commands for gen or rife")
    args = parser.parse_args(argv)
    if args.dry_run and args.cmd not in ("gen", "rife"):
        parser.error("--dry-run applies to gen and rife")
    if ((args.cmd == "gen" and args.method not in (None, "frames", "strips"))
            or (args.cmd == "rife" and args.method not in (None, "rife"))
            or (args.cmd == "prep" and args.method)):
        parser.error(f"--method {args.method} does not apply to {args.cmd}")

    exercises = json.loads(Path(__file__).with_name("spec.json").read_text(encoding="utf-8"))["exercises"]
    if args.slug:
        exercises = [exercise for exercise in exercises if exercise["slug"] == args.slug]
        if not exercises:
            parser.error(f"unknown slug {args.slug!r}")
    if args.batch:
        exercises = [exercise for exercise in exercises if exercise.get("batch") == args.batch]
    methods = (args.method,) if args.method else METHODS
    if args.cmd == "review":
        review(exercises, methods, ROOT)
    elif args.cmd in ("gen", "rife"):
        if args.cmd == "rife":
            methods = ("rife",)
        elif not args.method:
            methods = ("frames", "strips")
        pending = (job for exercise in exercises for method in methods
                   for job in jobs(exercise, ROOT / exercise["slug"], method))
        return run_jobs(pending, args.dry_run, parallel=2 if args.cmd == "gen" else 1)
    elif args.cmd == "prep":
        with (REPO / "docs/exercise-anim/manifest.csv").open(newline="", encoding="utf-8") as manifest:
            boxes = {row["slug"]: row["crop_box"] for row in csv.DictReader(manifest)}
        for exercise in exercises:
            slug = exercise["slug"]
            if slug not in boxes:
                raise ValueError(f"missing crop box for {slug}")
            prepare(exercise, boxes[slug], ROOT / slug)
    elif args.cmd == "check":
        for exercise in exercises:
            check(exercise, ROOT / exercise["slug"], methods)
    else:
        for exercise in exercises:
            for method in methods:
                assemble(exercise, ROOT / exercise["slug"], method)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        sys.exit(f"pilot: {error}")
