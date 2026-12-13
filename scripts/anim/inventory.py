#!/usr/bin/env python3
"""Inventory the source strips and rebuild the animation batch manifest."""
import argparse
from collections import Counter
import csv
from itertools import groupby
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import NamedTemporaryFile, TemporaryDirectory

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
IMAGES = ROOT / "images/exercises"
DOCS = ROOT / "docs/exercise-anim"
MANIFEST = DOCS / "manifest.csv"
DRAFTS = ROOT / "docs/exercise-loop-work/core/progress.tsv"
OCR = ROOT.parents[1] / "00 Assets/Video QA/vqa/ocr_bin"  # outside the repo; only --ocr needs it
FIELDS = (
    "slug names mg equipment pattern loop in_program batch status method "
    "src_bytes src_width src_height img_rev crop_box flags ocr_text anim_bytes "
    "poster_bytes registration_offset_px review_notes"
).split()
PRESERVE = (
    "status method anim_bytes poster_bytes registration_offset_px review_notes"
).split()

# Rules are in precedence order. A named motion wins over the target muscle.
PATTERNS = [
    ("combined/complex", r"\b(thruster|snatch|jerk|clean|turkish get up|push press|"
                         r"man maker|windmill|sots press|wood chopper to|push pull|skullover|"
                         r"devil press|plank pull through|renegade row)\b|"
                         r"\b(bridge|press|squat|lunge|curl|row|deadlift|clean|raise) "
                         r"(to |into |and )(press|extension|pullover|curl|row|reach|"
                         r"twist|rotate|wood|raise|squat|lunge|deadlift|jerk)\b|"
                         r"\b(squat (hold )?(curl|reach)|lunge rotate|lunge twist|"
                         r"rotational lift to press|six way lateral raise)\b"),
    ("jump/conditioning", r"\b(jumps?|jumping|jump squat|burpees?|jacks?|"
                          r"mountain climbers?|butt kicks?|high knees|inchworm|"
                          r"bear crawl|running)\b"),
    ("calf raise", r"\b(calf raises?|tibialis raises?)\b"),
    ("wrist", r"\b(wrist|finger curls?)\b"),
    ("carry/twist", r"\b(carr(y|ies)|farmers? (walk|march)|twist|rotation|rotational|"
                    r"wood ?chopper|side bend|windshield wipers?|car driver|dead hang)\b"),
    ("core", r"\b(plank|pallof|crunch|sit ups?|v ups?|hollow hold|wheel rollout|"
             r"bird dog|dead bug|heel touch|dragon flag|jackknife|supermans?|oblique pushdown|"
             r"scissor kick|hanging knee|knee tuck|l sit|leg raises?)\b"),
    ("pulldown/pull-up", r"\b(pull ?downs?|pull ?ups?|chin ?ups?|pullover|lat prayer)\b"),
    ("hip thrust/bridge", r"\b(hip thrusts?|bridges?|frog pumps?)\b"),
    ("hinge", r"\b(deadlifts?|rdls?|good morning|hyperextension|back extension|"
              r"pull through|swings?|rack pull|hip hinge|jefferson curl)\b"),
    ("curl", r"\b(curls?|glute ham raise)\b"),
    ("shrug", r"\bshrugs?\b"),
    ("fly", r"\b(fly|flyes|crossover|pec deck)\b"),
    ("raise", r"\b(raises?|scaption)\b"),
    ("extension", r"\b(triceps?|skull ?crusher|push ?down|leg extensions?|"
                  r"shoulder extension|kickbacks?|donkey kicks?|abduction|adduction|clamshells|tate press)\b"),
    ("push-up", r"\bpush ?ups?\b"),
    ("dip", r"\bdips?\b"),
    ("lunge/step-up", r"\b(lunges?|step ups?|step downs?|split squat)\b"),
    ("squat", r"\b(squats?|leg press|wall sit)\b"),
    ("row", r"\b(rows?|face pulls?|high pull)\b"),
    ("press", r"\bpress\b"),
]
PATTERNS = [(pattern, re.compile(rule)) for pattern, rule in PATTERNS]
SINGLE_JOINT = {"calf raise", "curl", "wrist", "raise", "shrug", "fly", "extension"}
LOOP_ORDER = {"c": 0, "p": 1, "off": 2, "a": 3}
FAMILIES = {
    "calf raise": "lower isolation", "extension": "isolation", "raise": "isolation",
    "curl": "arm isolation", "wrist": "arm isolation", "shrug": "upper isolation",
    "fly": "upper isolation", "press": "push", "push-up": "push", "dip": "push",
    "row": "pull", "pulldown/pull-up": "pull", "lunge/step-up": "knee dominant",
    "squat": "knee dominant", "hinge": "hip dominant", "hip thrust/bridge": "hip dominant",
}


def exercise_data():
    return json.loads(subprocess.check_output(
        ["node", str(Path(__file__).with_name("ex_data.mjs"))], text=True
    ))


def movement(exercise):
    name = " ".join(exercise["names"]).lower()
    name = re.sub(r"[^a-z0-9]+", " ", name.replace("’", "").replace("'", ""))
    mg = exercise["mg"]
    equipment = exercise["equipment"]
    if mg in {"adductors", "abductors"} and "leg raise" in name:
        return "raise"
    if mg == "back" and ("l sit" in name or equipment == "cable" and "pull in" in name):
        return "pulldown/pull-up"
    if mg == "triceps" and re.search(r"\b(dips?|push ?ups?|bench press)\b", name):
        name = re.sub(r"\btriceps?\b", "", name)
    for pattern, rule in PATTERNS:
        if rule.search(name):
            return pattern
    if mg == "core":
        return "core"
    if mg == "forearms" and equipment != "bodyweight":
        return "wrist"
    return "other"


def difficulty(row):
    pattern, loop = row["pattern"], row["loop"]
    if pattern == "combined/complex":
        tier = 4
    elif loop == "a":
        tier = 3
    elif pattern in SINGLE_JOINT or re.search(r"pullover|straight-arm.*pull", row["slug"]):
        tier = 0
    elif pattern in {"core", "carry/twist"}:
        tier = 1
    else:
        tier = 2
    return tier, LOOP_ORDER[loop]


def family(row):
    return FAMILIES.get(row["pattern"], row["pattern"])


def batch_cost(batch):
    def outliers(values):
        return len(batch) - Counter(values).most_common(1)[0][1]

    return (
        outliers(difficulty(row)[0] for row in batch),
        outliers(row["loop"] for row in batch),
        outliers(family(row) for row in batch),
        outliers(row["pattern"] for row in batch),
        outliers(row["equipment"] for row in batch),
        (len(batch) - 10) ** 2,
    )


def assign_batches(rows):
    """Partition each program group in difficulty order with minimum mixing."""
    ordered = sorted(rows, key=lambda row: (
        not row["in_program"], difficulty(row), family(row), row["pattern"],
        row["equipment"], row["slug"]
    ))
    batches = []
    for _, group in groupby(ordered, key=lambda row: row["in_program"]):
        group = list(group)
        # Each reachable endpoint keeps the best scoring partition of its prefix.
        best = {0: ((0,) * 6, 0)}
        for end in range(1, len(group) + 1):
            candidates = []
            for start in range(max(0, end - 12), end - 7):
                if start in best:
                    cost = batch_cost(group[start:end])
                    candidates.append((tuple(a + b for a, b in zip(best[start][0], cost)), start))
            if candidates:
                best[end] = min(candidates)
        if len(group) not in best:
            raise ValueError(f"Cannot split {len(group)} exercises into batches of 8–12")
        end = len(group)
        partition = []
        while end:
            start = best[end][1]
            partition.append(group[start:end])
            end = start
        batches.extend(reversed(partition))

    for number, batch in enumerate(batches, 1):
        for row in batch:
            row["batch"] = number
    return ordered


def divider_bands(image):
    """Find vertical edges supported by most sampled rows and pair gutter edges."""
    width, height = image.size
    gray = np.asarray(image.convert("L"), dtype=np.int16)
    profile_rows = gray[height // 50:height - height // 50:3]
    # The two-column difference also catches antialiased lines.
    contrast = profile_rows[:, 2:] - profile_rows[:, :-2]
    end = max(1, len(contrast) // 40)
    edges = []
    for sign, direction in enumerate((1, -1)):
        support = contrast * direction >= 4
        profile = support.mean(axis=0)
        # Equipment posts can be straight for most of the image. A seam also
        # needs to continue through the bands near the top and bottom.
        positions = np.flatnonzero(
            (profile >= 0.88) & (support[:end].mean(axis=0) >= 0.8)
            & (support[-end:].mean(axis=0) >= 0.8)
        )
        for run in np.split(positions, np.flatnonzero(np.diff(positions) > 1) + 1):
            if len(run):
                score = profile[run].max()
                peak = run[profile[run] == score]
                edges.append((int(round(peak.mean())) + 1, float(score), sign))

    bands = []
    for third in (width / 3, width * 2 / 3):
        nearby = [edge for edge in edges if abs(edge[0] - third) <= width * 0.14]
        if not nearby:
            bands.append(None)
            continue
        x, _, sign = max(nearby, key=lambda edge: (edge[1], -abs(edge[0] - third)))
        # Opposite edges close to the strongest peak bound a line or narrow gutter.
        partners = [edge for edge in nearby if edge[2] != sign and 2 <= abs(edge[0] - x) <= width * 0.035]
        if partners:
            other = max(partners, key=lambda edge: (edge[1], -abs(edge[0] - x)))[0]
            bands.append(tuple(sorted((x, other))))
        else:
            bands.append((x, x))
    return bands


def gap_cut(image, third):
    """Middle of the empty vertical gap nearest a third, so a cut never slices a figure."""
    width, _ = image.size
    gray = np.asarray(image.convert("L"), dtype=np.int16)
    ink = (np.abs(gray - np.median(gray[:40])) > 18).sum(axis=0)
    start = round(third - width * 0.08)
    empty = start + np.flatnonzero(ink[start:round(third + width * 0.08)] <= 2)
    runs = [run for run in np.split(empty, np.flatnonzero(np.diff(empty) > 1) + 1) if len(run) > 2]
    if not runs:
        return round(third)
    run = min(runs, key=lambda run: abs(run.mean() - third))
    return int(round(run.mean()))


def crop_panels(image):
    width, _ = image.size
    bands = divider_bands(image)
    flags = []
    if all(band is None for band in bands):
        flags.append("divider_unknown")
    elif any(band is None for band in bands):
        flags.append("divider_partial")
    thirds = (width / 3, width * 2 / 3)
    if any(band and abs(sum(band) / 2 - third) > width * 0.01
           for band, third in zip(bands, thirds)):
        flags.append("nonthirds")

    left, right = [band or (gap_cut(image, third),) * 2 for band, third in zip(bands, thirds)]
    boxes = f"0-{left[0]};{left[1]}-{right[0]};{right[1]}-{width}"
    return boxes, flags


def recognize_text(path, image, temp_dir):
    result = subprocess.run([OCR, path], capture_output=True, text=True)
    if result.returncode == 2:  # ocr.swift could not decode the image.
        png = Path(temp_dir) / "source.png"
        image.save(png)
        result = subprocess.run([OCR, png], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(
            f"OCR failed for {path.name} (exit {result.returncode}): {result.stderr.strip()}"
        )
    return result.stdout.strip()


def scan(rows, old_rows, drafts, temp_dir=None):
    for row in rows:
        slug = row["slug"]
        path = IMAGES / f"{slug}.webp"
        old = old_rows.get(slug, {})
        row.update({key: old.get(key, "pending" if key == "status" else "") for key in PRESERVE})
        if slug in drafts and slug not in old_rows:
            row["review_notes"] = f"Core loop draft: {drafts[slug]}"
        row["names"] = "|".join(row["names"])
        row["in_program"] = str(row["in_program"]).lower()
        row["src_bytes"] = os.stat(path).st_size
        with Image.open(path) as image:
            row["src_width"], row["src_height"] = image.size
            row["crop_box"], flags = crop_panels(image)
            if image.size != (1774, 887):
                flags.append("nonstandard_size")
            if row["loop"] == "off":
                flags.append("loop_off")
            row["ocr_text"] = recognize_text(path, image, temp_dir) if temp_dir else old.get("ocr_text", "")
            if row["ocr_text"]:
                flags.append("ocr_detected")
            row["flags"] = "|".join(flags)


def webp_sizes():
    return {path.stem: os.stat(path).st_size for path in IMAGES.glob("*.webp") if path.is_file()}


def read_csv(path, delimiter=","):
    with path.open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source, delimiter=delimiter))


def batches_in(rows):
    return [(number, list(batch)) for number, batch in groupby(rows, key=lambda row: int(row["batch"]))]


def verify(rows, exercises):
    sizes = webp_sizes()
    slugs = [row["slug"] for row in rows]
    catalog = {row["slug"]: row["in_program"] for row in exercises}
    loops = {row["slug"]: row["loop"] for row in exercises}
    if len(rows) != 1059 or len(set(slugs)) != len(rows):
        raise ValueError(f"Expected 1059 unique rows, found {len(rows)} rows and {len(set(slugs))} unique slugs")
    if set(slugs) != sizes.keys() or set(slugs) != catalog.keys():
        raise ValueError(
            f"Manifest and source slugs differ. Missing images: {sorted(set(slugs) - sizes.keys())}. "
            f"Extra images: {sorted(sizes.keys() - set(slugs))}. "
            f"Catalog differences: {sorted(catalog.keys() ^ set(slugs))}."
        )
    if sum(int(row["src_bytes"]) for row in rows) != sum(sizes.values()):
        raise ValueError("Manifest total does not match the exact WebP file sizes")
    for row in rows:
        slug = row["slug"]
        if int(row["src_bytes"]) != sizes[slug]:
            raise ValueError(f"{slug}: manifest source size differs from the file")
        if row["loop"] != loops[slug]:
            raise ValueError(f"{slug}: manifest loop setting differs from the app; rebuild the manifest")
        if row["in_program"] != str(catalog[slug]).lower():
            raise ValueError(f"{slug}: manifest program membership differs from EX")

    seen_non_program = False
    batches = batches_in(rows)
    for expected, (number, batch) in enumerate(batches, 1):
        if number != expected:
            raise ValueError(f"Expected consecutive batch {expected}, got {number}")
        if not 8 <= len(batch) <= 12:
            raise ValueError(f"Batch {number} has {len(batch)} exercises, outside 8–12")
        membership = {row["in_program"] for row in batch}
        if membership == {"false"}:
            seen_non_program = True
        elif membership != {"true"} or seen_non_program:
            raise ValueError(f"Batch {number} mixes membership or puts program exercises too late")
    other = sum(row["pattern"] == "other" for row in rows)
    if other * 100 >= 3 * len(rows):
        raise ValueError(f"{other} exercises marked other, expected under 3%")
    return len(batches), sum(sizes.values())


def build_readme(rows, ocr_enabled):
    loops = Counter(row["loop"] for row in rows)
    exceptions = {}
    for row in sorted(rows, key=lambda row: row["slug"]):
        for flag in row["flags"].split("|"):
            if flag:
                exceptions.setdefault(flag, []).append(row)
    batches = batches_in(rows)
    other = sorted(row["slug"] for row in rows if row["pattern"] == "other")
    program = sum(row["in_program"] == "true" for row in rows)
    program_batches = sum(batch[0]["in_program"] == "true" for _, batch in batches)
    total = sum(row["src_bytes"] for row in rows)
    drafts = sum(row["review_notes"].startswith("Core loop draft: ") for row in rows)
    lines = [
        "# Exercise animation inventory", "",
        f"The manifest covers {len(rows):,} WebP strips ({total:,} bytes).",
        f"{program} appear in a built-in program and {len(rows) - program:,} are pool-only.",
        f"There are {len(batches)} batches, including {program_batches} program batches. "
        "All have 8–12 exercises.",
        f"Loop counts are {loops['c']} return, {loops['p']} progressive, "
        f"{loops['a']} alternating and {loops['off']} off.",
        f"{drafts} rows carry draft notes from the core loop work.",
        "", "## Re-run", "",
        "Run `python3 scripts/anim/inventory.py` from the repo root. It uses Node, Pillow and NumPy.",
        "Use `--ocr` to scan every image with the local Vision OCR binary. "
        "The default run keeps OCR text already in the manifest.",
        "Status, method, animation bytes, poster bytes, registration offset and review notes are kept by slug.",
        "Run `python3 scripts/anim/inventory.py --check` to validate the manifest without writing files.",
        "", "## Exceptions", "",
        f"{sum(bool(row['flags']) for row in rows)} strips have at least one flag.", "",
    ]
    if ocr_enabled:
        lines.extend([f"OCR ran on all {len(rows):,} images. "
                      f"It reported text on {len(exceptions.get('ocr_detected', []))}.", ""])
    elif not exceptions.get("ocr_detected"):
        lines.extend(["This run did not scan for text. Run with `--ocr` to scan.", ""])
    lines.extend([
        "Crop boxes use full-height, half-open x ranges. Detected gutters are excluded.",
        "Undetected dividers are cut in the middle of the empty gap nearest each third.",
        "A partial detection uses one measured divider and one gap cut.",
        "A nonthirds flag means a measured divider is more than 1% of the image width from its expected third.",
        "", f"### Other pattern ({len(other)})", "",
        *[f"- `{slug}`" for slug in other], "",
    ])
    flag_order = ("nonstandard_size", "nonthirds", "divider_unknown", "divider_partial", "loop_off", "ocr_detected")
    for flag in flag_order:
        flagged = exceptions.get(flag, [])
        lines.extend([f"### {flag} ({len(flagged)})", ""])
        if not flagged:
            lines.extend(["None.", ""])
        for row in flagged:
            detail = ""
            if flag == "nonstandard_size":
                detail = f" ({row['src_width']}×{row['src_height']})"
            elif flag in {"nonthirds", "divider_partial", "divider_unknown"}:
                detail = f" (`{row['crop_box']}`)"
            lines.append(f"- `{row['slug']}`{detail}")
        if flagged:
            lines.append("")
    lines.extend([
        "## Batches", "",
        "Program batches go first. Within each group, simpler motions go first.",
        "Movement family and equipment guide the split within each difficulty and loop group.",
        "", "| Batch | Pattern | Slugs |", "| --- | --- | --- |",
    ])
    for number, batch in batches:
        patterns = ", ".join(dict.fromkeys(row["pattern"] for row in batch))
        slugs = ", ".join(f"`{row['slug']}`" for row in batch)
        marker = " (program)" if batch[0]["in_program"] == "true" else ""
        lines.append(f"| {number}{marker} | {patterns} | {slugs} |")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="validate the existing manifest without writing")
    mode.add_argument("--ocr", action="store_true", help="scan all source strips with the local Vision binary")
    args = parser.parse_args()
    exercises = exercise_data()
    if args.check:
        rows = read_csv(MANIFEST)
    else:
        old_rows = {row["slug"]: row for row in read_csv(MANIFEST)} if MANIFEST.exists() else {}
        drafts = {row["image_slug"]: row["draft"] for row in (read_csv(DRAFTS, "\t") if DRAFTS.exists() else []) if row["draft"]}
        rows = assign_batches([dict(row, pattern=movement(row)) for row in exercises])
        if args.ocr:
            with TemporaryDirectory(prefix="gainpath-anim-ocr-") as temp_dir:
                scan(rows, old_rows, drafts, temp_dir)
        else:
            scan(rows, old_rows, drafts)

    batch_count, total = verify(rows, exercises)
    if not args.check:
        readme = build_readme(rows, args.ocr)
        with NamedTemporaryFile("w", dir=DOCS, encoding="utf-8", newline="", delete=False) as output:
            temp_path = Path(output.name)
            try:
                writer = csv.DictWriter(output, fieldnames=FIELDS, lineterminator="\n")
                writer.writeheader()
                writer.writerows(rows)
                output.close()
                temp_path.replace(MANIFEST)
            finally:
                temp_path.unlink(missing_ok=True)
        (DOCS / "README.md").write_text(readme, encoding="utf-8")
    print(f"{len(rows):,} rows, {batch_count} batches, {total:,} source bytes")


if __name__ == "__main__":
    main()
