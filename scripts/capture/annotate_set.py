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


def slider_html(item: dict, rel_before: str, rel_after: str, boxes: list | None = None) -> str:
    title = html.escape(item.get("title") or item.get("scene") or "Comparison")
    scene = html.escape(str(item.get("scene") or ""))
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script>if (matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light';</script>
<style>
  :root {{ color-scheme: dark; --bg:#16181c; --ink:#f4f1ea; --muted:#a8a49a; --line:#2c3036; --gold:#e6a21a; }}
  html[data-theme="light"] {{ color-scheme: light; --bg:#f4f2ec; --ink:#14120e; --muted:#5c584e; --line:#ddd6c8; --gold:#a86b00; }}
  body {{ margin:0; background:var(--bg); color:var(--ink); font:15px/1.4 ui-sans-serif, system-ui, sans-serif; }}
  header {{ display:flex; justify-content:space-between; gap:12px; padding:12px 16px; border-bottom:1px solid var(--line); }}
  .wrap {{ display:grid; grid-template-columns: 320px 1fr; gap:12px; align-items:start; padding:12px 16px 24px; }}
  .stage {{ position:relative; max-width:min(1440px, 100%); margin:16px auto; }}
  .stage img {{ width:100%; display:block; user-select:none; }}
  .spot {{ position:absolute; z-index:3; pointer-events:none; border:2px solid var(--gold); border-radius:8px; box-shadow:0 0 0 4000px rgba(8,8,10,.58); }}
  html[data-theme="light"] .spot {{ box-shadow:0 0 0 4000px rgba(20,16,10,.28); }}
  .top {{ position:absolute; inset:0 auto 0 0; overflow:hidden; width:50%; border-right:2px solid var(--gold); }}
  .tag {{ position:absolute; top:8px; font-size:12px; letter-spacing:.04em; text-transform:uppercase; background:var(--gold); color:#1a1406; padding:2px 6px; border-radius:4px; }}
  .tag.was {{ left:8px; }}
  .tag.now {{ right:8px; }}
  ol.caps {{ max-width:min(1440px, 100%); margin:0 auto 32px; color:var(--muted); }}
  ol.caps li {{ margin:8px 0; cursor:pointer; line-height:1.35; }}
  ol.caps li:hover {{ color:var(--ink); }}
  input[type=range] {{ width:min(1440px, calc(100% - 32px)); display:block; margin:8px auto 24px; accent-color:var(--gold); }}
  button {{ background:transparent; color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:4px 10px; }}
</style>
</head>
<body>
<header>
  <div><strong>{title}</strong> <span style="color:var(--muted)">{scene}</span></div>
  <div><span id="pct">Half and half</span> · arrows move the split · <button id="th" type="button">Light</button></div>
</header>
<div class="wrap">
<ol class="caps">{"".join(f'<li data-x="{int(b.get("x") or 0)}" data-y="{int(b.get("y") or 0)}" data-w="{int(b.get("w") or 0)}" data-h="{int(b.get("h") or 0)}">{html.escape(str(b.get("caption") or ""))}</li>' for b in (boxes or [])) or "<li>No visual change</li>"}</ol>
<div>
<div class="stage" id="stage">
  <img src="{html.escape(rel_after)}" alt="Now">
  <div class="top" id="top"><img src="{html.escape(rel_before)}" alt="Was"></div>
  <div id="spot" class="spot" hidden></div>
</div>
<input id="r" type="range" min="0" max="1000" value="500" aria-label="Reveal was or now">
</div>
</div>
<script>
const top = document.getElementById('top');
const r = document.getElementById('r');
const stage = document.getElementById('stage');
function set(v) {{
  const pct = v / 10;
  top.style.width = pct + '%';
  const wide = stage.clientWidth + 'px';
  top.querySelector('img').style.width = wide;
  stage.querySelector(':scope > img').style.width = wide;
  const label = document.getElementById('pct');
  if (Math.abs(pct - 50) < 0.6) label.textContent = 'Half and half';
  else if (pct < 50) label.textContent = Math.round(100 - pct) + '% now';
  else label.textContent = Math.round(pct) + '% was';
}}
const spot = document.getElementById('spot');
document.querySelectorAll('.caps li[data-x]').forEach((li) => {{
  li.addEventListener('click', () => {{
    document.querySelectorAll('.caps li.on').forEach((n) => n.classList.remove('on'));
    li.classList.add('on');
    const img = stage.querySelector(':scope > img');
    const full = img.naturalWidth || img.width || 1;
    const tall = img.naturalHeight || img.height || 1;
    const sx = stage.clientWidth / full;
    const sy = stage.clientHeight / tall;
    spot.hidden = false;
    spot.style.left = (+li.dataset.x * sx) + 'px';
    spot.style.top = (+li.dataset.y * sy) + 'px';
    spot.style.width = Math.max(12, +li.dataset.w * sx) + 'px';
    spot.style.height = Math.max(12, +li.dataset.h * sy) + 'px';
    const cx = (+li.dataset.x + +li.dataset.w / 2) / full;
    r.value = String(Math.round(Math.min(1, Math.max(0, cx)) * 1000));
    set(+r.value);
  }});
}});
r.addEventListener('input', () => set(+r.value));
addEventListener('resize', () => set(+r.value));
addEventListener('keydown', (e) => {{
  if (e.key === 'ArrowLeft' || e.key === 'h') r.value = Math.max(0, +r.value - 20);
  if (e.key === 'ArrowRight' || e.key === 'l') r.value = Math.min(1000, +r.value + 20);
  if (e.key === 'Home') r.value = 0;
  if (e.key === 'End') r.value = 1000;
  if (e.key === '0') r.value = 500;
  set(+r.value);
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
            caps = items[i].get("captions") or []
            cap = str(caps[0]) if caps else f"{items[i].get('scene','')} · {items[i].get('regions',0)}"
            draw.text((x, y + thumbs[i].height + 4), cap[:48], fill=(244, 241, 234), font=font)
            x += thumb + pad
        y += row_h[r] + label + pad
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out, "PNG", optimize=True)


def gallery_html(items: list[dict]) -> str:
    """Keyboard review list. j/k move, enter opens the slider, type filters.

    A card grid of full composites hid the change under a tall screenshot.
    The list leads with the count and the first caption, the way a review
    queue leads with the decision.
    """
    rows = []
    for i, it in enumerate(items):
        n = it.get("regions", 0)
        same = it.get("identical")
        omitted = int(it.get("omitted") or 0)
        count = "No visual change" if same else f"{n} change{'s' if n != 1 else ''}"
        if omitted:
            count += f", {omitted} smaller not shown"
        first = ""
        caps = it.get("captions") or []
        if caps:
            first = str(caps[0])
        scene_name = str(it.get("title") or it.get("scene") or "")
        lead = first or scene_name
        theme_name = str(it.get("theme") or "")
        secondary = " · ".join(p for p in (scene_name if first and first != scene_name else "", theme_name) if p)
        tags = " ".join(
            str(it.get(k) or "")
            for k in ("lane", "scene", "theme", "width", "title")
        ).lower()
        rows.append(
            f"""<button type="button" class="row" data-i="{i}" data-tags="{html.escape(tags)}" data-before="{html.escape(it.get('before_rel') or it.get('preview_rel') or it['composite_rel'])}" data-after="{html.escape(it.get('preview_rel') or it['composite_rel'])}" data-slider="{html.escape(it['slider'])}">
  <span class="count">{html.escape(count)}</span>
  <span class="name">{html.escape(lead)}</span>
  <span class="where">{html.escape(secondary)}</span>
  <span class="meta">{html.escape(str(it.get('theme') or ''))} · {html.escape(str(it.get('width') or ''))}</span>
</button>"""
        )
    body = "\n".join(rows) or "<p class='empty'>No pairs in this folder.</p>"
    return f"""<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<title>Review changes</title>
<script>if (matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light';</script>
<style>
  :root {{ color-scheme: dark; --bg:#14161a; --elev:#1c1f25; --ink:#f4f1ea; --muted:#9c978c; --line:#2e333b; --gold:#e6a21a; --focus:#f4f1ea; }}
  html[data-theme="light"] {{ color-scheme: light; --bg:#f6f4ef; --elev:#fffcf7; --ink:#1a1814; --muted:#6a655c; --line:#e4ddd2; --gold:#8d5e00; --focus:#1a1814; }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; height:100vh; display:grid; grid-template-columns: 380px 1fr; background:var(--bg); color:var(--ink); font:14px/1.4 ui-sans-serif, system-ui, sans-serif; }}
  aside {{ border-right:1px solid var(--line); display:flex; flex-direction:column; min-height:0; }}
  header {{ padding:14px 14px 8px; display:flex; justify-content:space-between; align-items:center; gap:8px; }}
  h1 {{ font-size:15px; font-weight:600; margin:0; letter-spacing:-0.01em; }}
  input {{ margin:0 14px 8px; background:var(--elev); color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:8px 10px; }}
  input:focus {{ outline:2px solid var(--gold); outline-offset:1px; }}
  .list {{ overflow:auto; padding:4px; }}
  .row {{ width:100%; text-align:left; display:flex; flex-direction:column; align-items:flex-start; gap:1px; background:transparent; color:inherit; border:1px solid transparent; border-radius:8px; padding:8px 10px; cursor:pointer; }}
  .row .count {{ color:var(--gold); font-variant-numeric:tabular-nums; font-size:12px; }}
  .row .name {{ font-weight:600; }}
  .row .where, .row .meta {{ color:var(--muted); }}
  a {{ color:var(--gold); text-decoration:none; }}
  .row.on {{ background:var(--elev); border-color:var(--line); box-shadow:inset 2px 0 0 var(--gold); }}
  button.ghost {{ background:transparent; color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:4px 8px; }}
  main {{ display:flex; flex-direction:column; min-width:0; }}
  .bar {{ display:flex; justify-content:space-between; align-items:center; padding:10px 16px; border-bottom:1px solid var(--line); color:var(--muted); }}
  .stage {{ flex:1; overflow:auto; padding:16px; }}
  .frame {{ position:relative; width:100%; }}
  .frame img {{ width:100%; display:block; border-radius:8px; }}
  .top {{ position:absolute; inset:0 auto 0 0; width:50%; overflow:hidden; border-right:2px solid var(--gold); }}
  .top img {{ width:100%; max-width:none; }}
  input[type=range] {{ width:100%; margin-top:8px; accent-color:var(--gold); }}
  kbd {{ font:12px ui-sans-serif, system-ui; border:1px solid var(--line); border-radius:4px; padding:0 4px; }}
  .empty {{ color:var(--muted); padding:16px; }}
</style>
</head>
<body>
<aside>
  <header><h1>Changes</h1><button class="ghost" id="th" type="button">Light</button></header>
  <input id="q" placeholder="Filter scene, theme, width" aria-label="Filter">
  <div class="list" id="list">{body}</div>
</aside>
<main>
  <div class="bar"><span id="hint"><kbd>j</kbd> <kbd>k</kbd> move · <kbd>1</kbd>–<kbd>9</kbd> jump · <kbd>enter</kbd> slider · <kbd>f</kbd> filter</span><a id="open" href="#">Open slider</a></div>
  <div class="stage" id="stage">
    <div class="frame">
      <img id="now" alt="Now">
      <div class="top" id="top"><img id="was" alt="Was"></div>
    </div>
    <input id="r" type="range" min="0" max="1000" value="500" aria-label="Reveal was or now">
  </div>
</main>
<script>
const rows = [...document.querySelectorAll('.row')];
let cur = 0;
function visible() {{ return rows.filter(r => r.style.display !== 'none'); }}
function select(i) {{
  const vis = visible();
  if (!vis.length) return;
  cur = Math.max(0, Math.min(vis.length - 1, i));
  rows.forEach(r => r.classList.remove('on'));
  const row = vis[cur];
  row.classList.add('on');
  row.scrollIntoView({{ block: 'nearest' }});
  const now = document.getElementById('now');
  const was = document.getElementById('was');
  now.src = row.dataset.after || '';
  was.src = row.dataset.before || row.dataset.after || '';
  const open = document.getElementById('open');
  open.href = row.dataset.slider;
  const range = document.getElementById('r');
  range.value = '500';
  fit();
}}
function fit() {{
  const top = document.getElementById('top');
  const range = document.getElementById('r');
  const frame = document.querySelector('.frame');
  const pct = (+range.value) / 10;
  top.style.width = pct + '%';
  const wide = frame.clientWidth + 'px';
  document.getElementById('was').style.width = wide;
  document.getElementById('now').style.width = wide;
  const label = document.getElementById('hint');
  const words = Math.abs(pct - 50) < 0.6 ? 'Half and half' : (pct < 50 ? Math.round(100 - pct) + '% now' : Math.round(pct) + '% was');
  label.dataset.split = words;
}}
document.getElementById('r').addEventListener('input', fit);
document.getElementById('q').addEventListener('input', () => {{
  const q = document.getElementById('q').value.toLowerCase().trim();
  rows.forEach(r => {{ r.style.display = !q || r.dataset.tags.includes(q) ? '' : 'none'; }});
  select(0);
}});
document.getElementById('list').addEventListener('click', (e) => {{
  const row = e.target.closest('.row');
  if (!row) return;
  select(visible().indexOf(row));
}});
addEventListener('keydown', (e) => {{
  const typing = document.activeElement === document.getElementById('q');
  if (e.key === 'f' && !typing) {{ e.preventDefault(); document.getElementById('q').focus(); }}
  if (e.key === '/' && !typing) {{ e.preventDefault(); document.getElementById('q').focus(); }}
  if (typing && e.key === 'Escape') document.getElementById('q').blur();
  if (typing) return;
  if (e.key >= '1' && e.key <= '9') {{ e.preventDefault(); select(+e.key - 1); }}
  if (e.key === 'j' || e.key === 'ArrowDown') {{ e.preventDefault(); select(cur + 1); }}
  if (e.key === 'k' || e.key === 'ArrowUp') {{ e.preventDefault(); select(cur - 1); }}
  if (e.key === 'Enter') location.href = document.getElementById('open').href;
}});
document.getElementById('th').onclick = () => {{
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  document.getElementById('th').textContent = next === 'dark' ? 'Light' : 'Dark';
}};
if (rows.length) select(0);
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
        page = slider_html(pair, rel_b.as_posix(), rel_a.as_posix(), info.get("boxes") or [])
        slider_path.write_text(page)
        (lane_dir / f"{slug}-light.html").write_text(page.replace('data-theme="dark"', 'data-theme="light"', 1))
        item = {
            **pair,
            **{k: info[k] for k in ("regions", "identical", "jira", "note", "captions", "omitted")},
            "composite": str(dest),
            "composite_rel": dest.name,
            "preview_rel": os.path.relpath(after_rel, out_dir),
            "before_rel": os.path.relpath(before_rel, out_dir),
            "slider": f"sliders/{slug}.html",
        }
        done.append(item)
        by_lane.setdefault(lane, []).append(item)
        print(f"{slug}: {info['regions']} regions identical={info['identical']}", flush=True)
    for lane, items in by_lane.items():
        contact_sheet(items, out_dir / f"contact-{lane}.png")
    page = gallery_html(done)
    (out_dir / "index.html").write_text(page)
    (out_dir / "index-light.html").write_text(page.replace('data-theme="dark"', 'data-theme="light"', 1).replace(">Light<", ">Dark<", 1))
    rows = []
    for it in done:
        rows.append(
            {
                "scene": it.get("scene"),
                "theme": it.get("theme"),
                "width": it.get("width"),
                "kind": "after",
                "lane": it.get("lane"),
                "ticket": "IDX-1114",
                "pr": "https://github.com/emberyard/idx/pull/824",
                "commit": it.get("commit"),
                "path": it.get("composite"),
                "note": ", ".join(it.get("captions") or []) or "no visual change",
            }
        )
    (out_dir / "manifest.json").write_text(json.dumps({"pairs": done, "rows": rows}, indent=2))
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
