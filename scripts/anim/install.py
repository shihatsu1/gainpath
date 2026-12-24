#!/usr/bin/env python3
"""Install reviewed demos, or mark lifts held.

install.py <slug> [...]                copy the sprite, add to EX_ANIM, mark approved
install.py --hold "<reason>" <slug>    mark held; the app keeps its current picture

Prints the exercise names as JSON for app_check.mjs. Run only after checking all 12 frames.
"""
import argparse
import csv
import json
import re
import shutil
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MANIFEST = REPO / "docs/exercise-anim/manifest.csv"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slugs", nargs="+")
    parser.add_argument("--hold", metavar="REASON")
    args = parser.parse_args()

    raw = MANIFEST.read_bytes().decode("utf-8")
    newline = "\r\n" if "\r\n" in raw else "\n"
    rows = list(csv.DictReader(raw.splitlines()))
    by_slug = {row["slug"]: row for row in rows}
    exercises = REPO / "js/exercises.js"
    code = exercises.read_text(encoding="utf-8")

    for slug in args.slugs:
        row = by_slug[slug]
        if args.hold:
            row.update(status="held", review_notes=args.hold)
            continue
        sprite = REPO / "scripts/.gen/anim-pilot" / slug / "sheet/sprite.webp"
        shutil.copyfile(sprite, REPO / "images/exercises/anim" / f"{slug}.webp")
        row.update(status="approved", method="sheet12", anim_bytes=str(sprite.stat().st_size),
                   review_notes="passes")
        if f"'{slug}':" not in re.search(r"const EX_ANIM=\{.*?\};", code).group(0):
            code, count = re.subn(r"(const EX_ANIM=\{.*?)\};", rf"\1,'{slug}':0}};", code, count=1)
            assert count == 1

    exercises.write_text(code, encoding="utf-8")
    with MANIFEST.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator=newline)
        writer.writeheader()
        writer.writerows(rows)
    if not args.hold:
        total = sum(row["status"] == "approved" for row in rows)
        log = REPO / "CHANGELOG.md"
        text, count = re.subn(r"^- \d+ exercises(, including the built-in program lifts, now show a 12-frame)",
                              rf"- {total} exercises\1", log.read_text(encoding="utf-8"), count=1, flags=re.M)
        assert count == 1
        log.write_text(text, encoding="utf-8")
        print(json.dumps([by_slug[slug]["names"].split("|")[0] for slug in args.slugs]))


if __name__ == "__main__":
    main()
