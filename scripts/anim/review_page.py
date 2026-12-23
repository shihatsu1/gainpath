#!/usr/bin/env python3
"""Build an offline animation review page from notes.json."""

import argparse
from base64 import b64encode
from html import escape
import json
from mimetypes import guess_type
from pathlib import Path


REPO = Path(__file__).resolve().parents[2]
HEADER = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GainPath animation review</title>
<style>
:root{color-scheme:dark;background:#0C1512;color:#edf2ed;font:16px system-ui,sans-serif}
main{width:min(100% - 2rem,48rem);margin:1rem auto}
section{margin-block:2rem;overflow-wrap:anywhere}
.verdict,figcaption{color:#C6F24E}.note{white-space:pre-wrap}
.demo{width:min(100%,296px);aspect-ratio:296/444;overflow:hidden}
.demo img{display:block;width:1200%;height:100%;max-width:none}
.controls{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;margin-top:.5rem}
button{min-height:44px;padding:0 .75rem;font:inherit;color:#C6F24E;background:#18241e;
  border:1px solid #C6F24E;border-radius:.375rem;cursor:pointer}
figure{margin:1rem 0}figcaption{margin-bottom:.375rem}
figure img{display:block;width:100%;height:auto}
</style>
<main>
<h1>GainPath animation review</h1>
"""
FOOTER = """</main>
<script>
for (const section of document.querySelectorAll('section')) {
  const sprite = section.querySelector('.demo img');
  const count = section.querySelector('output');
  const pause = section.querySelector('.pause');
  let frame = 0;
  let timer;
  const step = (direction) => {
    frame = (frame + direction + 12) % 12;
    sprite.style.transform = `translateX(${-frame * 100 / 12}%)`;
    count.value = `Frame ${frame + 1} / 12`;
  };
  const setPlaying = (playing) => {
    clearInterval(timer);
    timer = playing ? setInterval(() => step(1), 200) : undefined;
    pause.textContent = playing ? 'Pause' : 'Play';
  };
  pause.onclick = () => setPlaying(timer === undefined);
  for (const button of section.querySelectorAll('[data-step]')) {
    button.onclick = () => {
      setPlaying(false);
      step(Number(button.dataset.step));
    };
  }
  setPlaying(true);
}
</script>
</html>
"""


def image_url(path):
    mime, _ = guess_type(path)
    if not mime or not mime.startswith("image/"):
        raise ValueError(f"Unknown image type: {path}")
    encoded = b64encode((REPO / path).read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def figure(label, path):
    label = escape(label)
    return f'<figure><figcaption>{label}</figcaption><img src="{image_url(path)}" alt="{label}"></figure>'


def lift(entry):
    slug = entry["slug"]
    title, verdict, note = (escape(entry[key]) for key in ("title", "verdict", "note"))
    sprite = image_url(f"scripts/.gen/anim-pilot/{slug}/sheet/sprite.webp")
    current = figure("Current picture", f"images/exercises/{slug}.webp")
    extras = "\n".join(figure(item["label"], item["path"]) for item in entry.get("extra", []))
    return f"""<section>
<h2>{title}</h2>
<p class="verdict">{verdict}</p>
<p class="note">{note}</p>
<div class="demo"><img src="{sprite}" alt="{title} movement demo" width="3552" height="444"></div>
<div class="controls">
  <button class="pause">Pause</button>
  <button data-step="-1" aria-label="Previous frame">Prev</button>
  <button data-step="1" aria-label="Next frame">Next</button>
  <output aria-live="off">Frame 1 / 12</output>
</div>
{current}
{extras}
</section>
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("notes", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    notes = json.loads(args.notes.read_text(encoding="utf-8"))
    args.output.write_text(HEADER + "".join(map(lift, notes)) + FOOTER, encoding="utf-8")


if __name__ == "__main__":
    main()
