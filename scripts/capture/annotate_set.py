"""Build annotated composites, sliders, a contact sheet, and one gallery.

Inputs:
  a folder of before-<scene>-<theme>-<w>.png / after-...
  or a manifest.json: {"pairs":[{"before","after","lane","scene","theme","width","title"}]}
  or the overnight baseline + assets/after/<lane> layout.

No network at view time. Styling follows the report kit's dark graphite
surface, hairline borders, and gold accent, inlined so the page stands alone.
Ticket keys stay in the file names and the source line, which is what a
reviewer opens this gallery to see.
"""

from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from annotate_render import load_font, parse_name, render_composite

PAIR_RE = re.compile(
    r"^(before|after)-(?P<scene>.+)-(?P<theme>dark|light|balanced)-(?P<width>\d+)$"
)


def discover_folder(folder: Path) -> list[dict]:
    pairs = []
    befores = sorted(folder.glob("before-*.png"))
    for b in befores:
        m = PAIR_RE.match(b.stem)
        if not m:
            continue
        after = folder / f"after-{m['scene']}-{m['theme']}-{m['width']}.png"
        if not after.exists():
            continue
        pairs.append(
            {
                "before": str(b),
                "after": str(after),
                "lane": folder.name,
                "scene": m["scene"],
                "theme": m["theme"],
                "width": m["width"],
                "title": m["scene"].replace("-", " "),
            }
        )
    return pairs


def discover_baseline(root: Path) -> list[dict]:
    """baseline/<scene>.png with assets/after/<lane>/<scene>.png, or shot pairs."""
    base = root / "baseline"
    after_root = root / "assets" / "after"
    pairs = []
    if base.is_dir() and after_root.is_dir():
        for lane_dir in sorted(p for p in after_root.iterdir() if p.is_dir()):
            for after in sorted(lane_dir.glob("*.png")):
                if after.stem.endswith("-jira"):
                    continue
                before = base / after.name
                if not before.exists():
                    # scene-theme-width without a before- prefix
                    info = parse_name(after)
                    alt = base / after.name
                    if not alt.exists():
                        continue
                info = parse_name(after)
                pairs.append(
                    {
                        "before": str(before),
                        "after": str(after),
                        "lane": lane_dir.name,
                        "scene": info["scene"] or after.stem,
                        "theme": info["theme"] or "dark",
                        "width": info["width"] or str(Image.open(after).size[0]),
                        "title": (info["scene"] or after.stem).replace("-", " "),
                    }
                )
    return pairs


def discover(source: Path) -> list[dict]:
    if source.is_file() and source.suffix == ".json":
        data = json.loads(source.read_text())
        return list(data["pairs"] if isinstance(data, dict) else data)
    pairs = discover_folder(source)
    if pairs:
        return pairs
    # A research root: any before/after siblings plus baseline layout.
    pairs = discover_baseline(source)
    for folder in [source, *source.glob("*")]:
        if folder.is_dir():
            pairs.extend(discover_folder(folder))
    # de-dup
    seen = set()
    out = []
    for p in pairs:
        key = (p["before"], p["after"])
        if key in seen:
            continue
        seen.add(key)
        out.append(p)
    return out


def slider_html(item: dict, rel_before: str, rel_after: str) -> str:
    title = html.escape(item.get("title") or item.get("scene") or "Comparison")
    scene = html.escape(str(item.get("scene") or ""))
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<title>{title}</title>
<style>
  :root {{ color-scheme: dark; --bg:#16181c; --ink:#f4f1ea; --muted:#a8a49a; --line:#2c3036; --gold:#e6a21a; }}
  html[data-theme="light"] {{ color-scheme: light; --bg:#f4f2ec; --ink:#14120e; --muted:#5c584e; --line:#ddd6c8; --gold:#a86b00; }}
  body {{ margin:0; background:var(--bg); color:var(--ink); font:15px/1.4 ui-sans-serif, system-ui, sans-serif; }}
  header {{ display:flex; justify-content:space-between; gap:12px; padding:12px 16px; border-bottom:1px solid var(--line); }}
  .stage {{ position:relative; max-width:min(1440px, 100%); margin:16px auto; }}
  .stage img {{ width:100%; display:block; user-select:none; }}
  .top {{ position:absolute; inset:0; overflow:hidden; width:50%; }}
  input[type=range] {{ width:min(1440px, calc(100% - 32px)); display:block; margin:8px auto 24px; accent-color:var(--gold); }}
  button {{ background:transparent; color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:4px 10px; }}
</style>
</head>
<body>
<header>
  <div><strong>{title}</strong> <span style="color:var(--muted)">{scene}</span></div>
  <div>WAS is the left reveal · arrows move the split · <button id="th" type="button">Light</button></div>
</header>
<div class="stage" id="stage">
  <img src="{html.escape(rel_after)}" alt="Now">
  <div class="top" id="top"><img src="{html.escape(rel_before)}" alt="Was"></div>
</div>
<input id="r" type="range" min="0" max="1000" value="500" aria-label="Reveal was or now">
<script>
const top = document.getElementById('top');
const r = document.getElementById('r');
const stage = document.getElementById('stage');
function set(v) {{
  const pct = v / 10;
  top.style.width = pct + '%';
  const img = top.querySelector('img');
  img.style.width = stage.clientWidth + 'px';
}}
r.addEventListener('input', () => set(r.value));
addEventListener('resize', () => set(r.value));
addEventListener('keydown', (e) => {{
  if (e.key === 'ArrowLeft') r.value = Math.max(0, +r.value - 20);
  if (e.key === 'ArrowRight') r.value = Math.min(1000, +r.value + 20);
  set(r.value);
}});
document.getElementById('th').onclick = () => {{
  const html = document.documentElement;
  const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
  html.dataset.theme = next;
  document.getElementById('th').textContent = next === 'dark' ? 'Light' : 'Dark';
}};
set(500);
</script>
</body>
</html>
"""


def contact_sheet(items: list[dict], out: Path, thumb: int = 360) -> None:
    if not items:
        return
    font = load_font(14)
    thumbs = []
    for it in items:
        im = Image.open(it["composite"]).convert("RGB")
        h = max(1, int(im.height * thumb / im.width))
        im = im.resize((thumb, h), Image.Resampling.LANCZOS)
        thumbs.append(im)
    pad = 12
    label = 22
    cols = 2 if len(thumbs) > 1 else 1
    rows = (len(thumbs) + cols - 1) // cols
    row_h = [0] * rows
    for i, im in enumerate(thumbs):
        row_h[i // cols] = max(row_h[i // cols], im.height)
    W = cols * thumb + (cols + 1) * pad
    H = sum(h + label for h in row_h) + (rows + 1) * pad
    sheet = Image.new("RGB", (W, H), (22, 24, 28))
    draw = ImageDraw.Draw(sheet)
    y = pad
    for r in range(rows):
        x = pad
        for c in range(cols):
            i = r * cols + c
            if i >= len(thumbs):
                break
            sheet.paste(thumbs[i], (x, y))
            cap = f"{items[i].get('scene','')} · {items[i].get('regions',0)} changes"
            draw.text((x, y + thumbs[i].height + 2), cap[:48], fill=(244, 241, 234), font=font)
            x += thumb + pad
        y += row_h[r] + label + pad
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out, "PNG", optimize=True)


def gallery_html(items: list[dict]) -> str:
    cards = []
    for it in items:
        tags = " ".join(
            [
                str(it.get("lane") or ""),
                str(it.get("scene") or ""),
                str(it.get("theme") or ""),
                str(it.get("width") or ""),
            ]
        )
        n = it.get("regions", 0)
        same = "no visual change" if it.get("identical") else f"{n} change{'s' if n != 1 else ''}"
        cards.append(
            f"""<a class="card" data-tags="{html.escape(tags)}" href="{html.escape(it['slider'])}">
  <img src="{html.escape(it['composite_rel'])}" alt="">
  <div class="meta"><strong>{html.escape(str(it.get('title') or ''))}</strong>
  <span>{html.escape(same)} · {html.escape(str(it.get('theme') or ''))} · {html.escape(str(it.get('width') or ''))}</span></div>
</a>"""
        )
    lanes = sorted({str(i.get("lane") or "") for i in items if i.get("lane")})
    scenes = sorted({str(i.get("scene") or "") for i in items if i.get("scene")})
    themes = sorted({str(i.get("theme") or "") for i in items if i.get("theme")})
    widths = sorted({str(i.get("width") or "") for i in items if i.get("width")})

    def chips(kind, values):
        btns = [f'<button type="button" data-filter="{html.escape(v)}">{html.escape(v or "any")}</button>' for v in values]
        return f'<div class="chips" data-kind="{kind}"><span>{kind}</span>{"".join(btns)}</div>'

    body = "\n".join(cards) or "<p>No pairs.</p>"
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<title>WAS / NOW review</title>
<style>
  :root {{ color-scheme: dark; --bg:#121418; --paper:#1a1d22; --ink:#f3f0e8; --muted:#a39e92; --line:#2a2e34; --gold:#e6a21a; }}
  html[data-theme="light"] {{ color-scheme: light; --bg:#f3f1eb; --paper:#fffdf8; --ink:#16140f; --muted:#5e5a50; --line:#e2dcd0; --gold:#8a5a00; }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; background:var(--bg); color:var(--ink); font:15px/1.45 ui-sans-serif, system-ui, sans-serif; }}
  header {{ padding:16px 20px 8px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; gap:16px; align-items:flex-end; }}
  h1 {{ font-size:22px; font-weight:600; margin:0; }}
  h1 span {{ color:var(--muted); font-weight:400; }}
  .filters {{ padding:10px 20px 0; display:flex; flex-wrap:wrap; gap:8px 18px; }}
  .chips {{ display:flex; flex-wrap:wrap; gap:6px; align-items:center; }}
  .chips span {{ color:var(--muted); margin-right:4px; }}
  button {{ background:var(--paper); color:var(--ink); border:1px solid var(--line); border-radius:999px; padding:3px 10px; cursor:pointer; }}
  button.on {{ border-color:var(--gold); color:var(--gold); }}
  .grid {{ display:grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap:12px; padding:16px 20px 40px; }}
  .card {{ display:block; background:var(--paper); border:1px solid var(--line); border-radius:10px; overflow:hidden; color:inherit; text-decoration:none; }}
  .card img {{ width:100%; display:block; background:#000; cursor:zoom-in; }}
  .meta {{ padding:8px 10px 10px; display:flex; flex-direction:column; gap:2px; }}
  .meta span {{ color:var(--muted); font-size:13px; }}
  #light {{ position:fixed; inset:0; background:rgba(0,0,0,.88); display:none; align-items:center; justify-content:center; z-index:5; }}
  #light.open {{ display:flex; }}
  #light img {{ max-width:96vw; max-height:96vh; }}
</style>
</head>
<body>
<header>
  <h1>Was, then now <span>drag the slider on a card, or click a picture to enlarge</span></h1>
  <button id="th" type="button">Light</button>
</header>
<div class="filters">
  {chips("lane", lanes)}
  {chips("scene", scenes)}
  {chips("theme", themes)}
  {chips("width", widths)}
</div>
<div class="grid" id="grid">
{body}
</div>
<div id="light"><img alt=""></div>
<script>
const state = {{ lane:'', scene:'', theme:'', width:'' }};
document.querySelectorAll('.chips').forEach(group => {{
  group.addEventListener('click', (e) => {{
    const b = e.target.closest('button');
    if (!b) return;
    const kind = group.dataset.kind;
    const v = b.dataset.filter;
    state[kind] = state[kind] === v ? '' : v;
    group.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && state[kind] === v));
    apply();
  }});
}});
function apply() {{
  document.querySelectorAll('.card').forEach(card => {{
    const tags = card.dataset.tags.split(/\\s+/);
    const ok = Object.values(state).every(v => !v || tags.includes(v));
    card.style.display = ok ? '' : 'none';
  }});
}}
const light = document.getElementById('light');
document.getElementById('grid').addEventListener('click', (e) => {{
  const img = e.target.closest('img');
  if (!img) return;
  e.preventDefault();
  light.querySelector('img').src = img.src;
  light.classList.add('open');
}});
light.addEventListener('click', () => light.classList.remove('open'));
addEventListener('keydown', (e) => {{ if (e.key === 'Escape') light.classList.remove('open'); }});
document.getElementById('th').onclick = () => {{
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  document.getElementById('th').textContent = next === 'dark' ? 'Light' : 'Dark';
}};
</script>
</body>
</html>
"""


def build(source: Path, out_dir: Path, limit: int | None = None) -> list[dict]:
    pairs = discover(source)
    if limit:
        pairs = pairs[:limit]
    out_dir.mkdir(parents=True, exist_ok=True)
    done = []
    by_lane: dict[str, list] = {}
    for pair in pairs:
        lane = str(pair.get("lane") or "lane")
        scene = str(pair.get("scene") or "scene")
        theme = str(pair.get("theme") or "dark")
        width = str(pair.get("width") or "")
        slug = f"{lane}-{scene}-{theme}-{width}".strip("-")
        dest = out_dir / f"{slug}.png"
        info = render_composite(
            Path(pair["before"]),
            Path(pair["after"]),
            dest,
            title=pair.get("title"),
            theme=theme if theme in {"dark", "light"} else "dark",
        )
        lane_dir = out_dir / "sliders"
        lane_dir.mkdir(exist_ok=True)
        # Copy is unnecessary: slider points at the original files via relative path.
        before_rel = Path(pair["before"])
        after_rel = Path(pair["after"])
        slider_path = lane_dir / f"{slug}.html"
        try:
            rel_b = before_rel.resolve().relative_to(slider_path.parent.resolve())
            rel_a = after_rel.resolve().relative_to(slider_path.parent.resolve())
            # relative_to fails across roots. Use os.path.relpath.
        except ValueError:
            rel_b = rel_a = None
        import os
        rel_b = Path(os.path.relpath(before_rel, slider_path.parent))
        rel_a = Path(os.path.relpath(after_rel, slider_path.parent))
        slider_path.write_text(slider_html(pair, rel_b.as_posix(), rel_a.as_posix()))
        item = {
            **pair,
            **{k: info[k] for k in ("regions", "identical", "jira", "note", "captions")},
            "composite": str(dest),
            "composite_rel": dest.name,
            "slider": f"sliders/{slug}.html",
        }
        done.append(item)
        by_lane.setdefault(lane, []).append(item)
        print(f"{slug}: {info['regions']} regions identical={info['identical']}", flush=True)
    for lane, items in by_lane.items():
        contact_sheet(items, out_dir / f"contact-{lane}.png")
    (out_dir / "index.html").write_text(gallery_html(done))
    (out_dir / "manifest.json").write_text(json.dumps(done, indent=2))
    return done


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("source")
    p.add_argument("out")
    p.add_argument("--limit", type=int, default=0)
    args = p.parse_args()
    build(Path(args.source), Path(args.out), args.limit or None)


if __name__ == "__main__":
    main()
