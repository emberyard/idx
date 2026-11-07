"""Build one WAS/NOW composite, a Jira JPEG, and (via annotate_set) a gallery.

Highlight is amber (#E6A21A) with a near-black outer stroke and a white
inner stroke so the same boxes read on light and dark UI. Not purple.
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from annotate_diff import align_top_left, diff_regions, images_identical

AMBER = (230, 162, 26, 255)
INK = (12, 12, 14, 255)
PAPER_DARK = (22, 24, 28, 255)
PAPER_LIGHT = (244, 242, 236, 255)
MUTED_DARK = (168, 164, 154, 255)
MUTED_LIGHT = (70, 66, 58, 255)
WHITE = (255, 255, 255, 255)
PANEL_MAX = 1600
COMPOSITE_SIDE_LIMIT = 2400
HEADER_H = 84
LEGEND_ROW = 28
PAD = 20
GAP = 16
JIRA_WIDTH = 1600
JIRA_QUALITY = 60
JIRA_MAX_BYTES = 300 * 1024

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial.ttf",
    "/System/Library/Fonts/SFNS.ttf",
]


def load_font(size: int) -> ImageFont.ImageFont:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def load_rgb(path: Path) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    return np.asarray(im)


def parse_name(path: Path) -> dict:
    """before-<scene>-<theme>-<width>.png → parts. Unknown fields stay blank."""
    stem = path.stem
    parts = stem.split("-")
    info = {"scene": "", "theme": "", "width": "", "role": ""}
    if parts and parts[0] in {"before", "after", "was", "now"}:
        info["role"] = parts[0]
        parts = parts[1:]
    if len(parts) >= 3 and parts[-1].isdigit() and parts[-2] in {"dark", "light", "balanced"}:
        info["width"] = parts[-1]
        info["theme"] = parts[-2]
        info["scene"] = "-".join(parts[:-2])
    elif parts:
        info["scene"] = "-".join(parts)
    return info


def git_commit() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            stderr=subprocess.DEVNULL,
            cwd=str(Path(__file__).resolve().parents[2]),
            timeout=3,
        )
        return out.decode().strip()
    except (subprocess.SubprocessError, OSError):
        return "unknown"


def load_regions_file(path: Path | None) -> tuple[list[dict] | None, list[str] | None]:
    """Returns (explicit boxes or None, captions or None)."""
    if path is None:
        return None, None
    data = json.loads(path.read_text())
    if isinstance(data, dict) and "auto" in data:
        caps = [str(c) for c in data["auto"]]
        return None, caps
    if isinstance(data, list):
        boxes = []
        for item in data:
            boxes.append(
                {
                    "x": int(item["x"]),
                    "y": int(item["y"]),
                    "w": int(item["w"]),
                    "h": int(item["h"]),
                    "caption": str(item.get("caption") or ""),
                }
            )
        return boxes, None
    raise SystemExit(f"regions file must be a list or {{'auto': [...]}}: {path}")


def place_name(region: dict, width: int, height: int) -> str:
    """Where on the screen, in words. Coordinates stay available, they are not the caption."""
    if region.get("caption"):
        return str(region["caption"])
    x, y, w, h = region["x"], region["y"], region["w"], region["h"]
    # Name the surface when the box is the shape of one. Otherwise say where.
    if y > height * 0.82 and h < height * 0.16:
        return "Footer"
    if x < width * 0.24 and h > height * 0.28 and w < width * 0.4:
        return "Sidebar"
    # The composer is the wide bar docked at the bottom. A chat bubble is also
    # wide and short, and it sits higher, so it must not take this name.
    if (y + h) > height * 0.86 and w > width * 0.3 and h < height * 0.22:
        return "Composer"
    cx = x + w / 2
    cy = y + h / 2
    col = "left" if cx < width * 0.34 else "right" if cx > width * 0.66 else ""
    row = "Upper" if cy < height * 0.34 else "Lower" if cy > height * 0.66 else "Middle"
    return f"{row} {col}".strip()


def captions_for(regions: list[dict], auto_caps: list[str] | None, width: int, height: int) -> list[str]:
    out = []
    for i, r in enumerate(regions):
        if r.get("caption"):
            out.append(str(r["caption"]))
        elif auto_caps and i < len(auto_caps):
            out.append(auto_caps[i])
        else:
            out.append(place_name(r, width, height))
    # Two bubbles both called "Upper" are useless. Number the repeats.
    counts: dict[str, int] = {}
    for cap in out:
        counts[cap] = counts.get(cap, 0) + 1
    seen: dict[str, int] = {}
    named = []
    for cap in out:
        if counts[cap] == 1:
            named.append(cap)
            continue
        seen[cap] = seen.get(cap, 0) + 1
        named.append(f"{cap} {seen[cap]}")
    return named


def _fit(im: Image.Image, max_w: int) -> tuple[Image.Image, float]:
    if im.width <= max_w:
        return im, 1.0
    scale = max_w / im.width
    nh = max(1, int(round(im.height * scale)))
    return im.resize((max_w, nh), Image.Resampling.LANCZOS), scale


def _paste_crop(sheet: Image.Image, src: Image.Image, reg: dict, x: int, y: int, cw: int, ch: int, align: str = "left") -> int:
    """Crop scaled to the row height so a wide change stays readable."""
    pad = 8
    x0 = max(0, int(reg["x"]) - pad)
    y0 = max(0, int(reg["y"]) - pad)
    x1 = min(src.width, int(reg["x"] + reg["w"]) + pad)
    y1 = min(src.height, int(reg["y"] + reg["h"]) + pad)
    if x1 <= x0 or y1 <= y0:
        return 0
    crop = src.crop((x0, y0, x1, y1))
    nh = ch
    nw = max(1, int(round(crop.width * (ch / crop.height))))
    crop = crop.resize((nw, nh), Image.Resampling.LANCZOS)
    if nw > cw:
        # A footer label starts at the left. A wide bubble's words are in the middle.
        left = 0 if align == "left" else max(0, (nw - cw) // 2)
        crop = crop.crop((left, 0, left + cw, nh))
    sheet.paste(crop, (x, y))
    return crop.width


def _rounded_box(draw: ImageDraw.ImageDraw, box, scale: float, ox: int, oy: int, number: int, font):
    x, y, w, h = box["x"], box["y"], box["w"], box["h"]
    x0 = ox + x * scale
    y0 = oy + y * scale
    x1 = ox + (x + w) * scale
    y1 = oy + (y + h) * scale
    # Pad a few source pixels so the stroke is not glued to the change.
    pad = 3 * scale
    rect = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
    radius = max(6, int(8 * scale))
    # One amber stroke. A dark halo keeps it readable on light UI; a white
    # halo keeps it readable on dark UI. Three full strokes read as a muddy border.
    draw.rounded_rectangle(rect, radius=radius, outline=(0, 0, 0, 180), width=3)
    draw.rounded_rectangle(rect, radius=radius, outline=AMBER, width=2)
    badge = 18
    bx0, by0 = rect[0], max(0, rect[1] - badge - 4)
    draw.rounded_rectangle([bx0, by0, bx0 + badge, by0 + badge], radius=6, fill=AMBER, outline=INK, width=1)
    label = str(number)
    tw = draw.textlength(label, font=font)
    draw.text((bx0 + (badge - tw) / 2, by0 + 3), label, fill=INK, font=font)


def render_composite(
    before_path: Path,
    after_path: Path,
    out_path: Path,
    *,
    title: str | None = None,
    regions_path: Path | None = None,
    theme: str = "dark",
    commit: str | None = None,
) -> dict:
    before = load_rgb(before_path)
    after = load_rgb(after_path)
    a, b, meta = align_top_left(before, after)
    explicit, auto_caps = load_regions_file(regions_path)
    same = images_identical(before, after)
    if explicit is not None:
        regions = explicit
        same = False if regions else same
    elif same:
        regions = []
    else:
        regions = diff_regions(before, after)
    caps = captions_for(regions, auto_caps, a.shape[1], a.shape[0])
    omitted = int(getattr(regions, "omitted", 0) or 0)

    info = parse_name(before_path)
    if theme:
        info["theme"] = theme or info["theme"]
    title = title or (info["scene"].replace("-", " ") if info["scene"] else before_path.stem)
    commit = commit or git_commit()

    dark = (theme or "dark").lower() != "light"
    paper = PAPER_DARK if dark else PAPER_LIGHT
    muted = MUTED_DARK if dark else MUTED_LIGHT
    fg = WHITE if dark else INK

    im_a = Image.fromarray(a, "RGB")
    im_b = Image.fromarray(b, "RGB")
    # Always side by side. Stacking a 1440 pair made a tall sheet where the
    # eye could not compare. Scale each panel so the pair stays within 2400.
    chrome = PAD * 2 + GAP
    panel_cap = min(PANEL_MAX, (COMPOSITE_SIDE_LIMIT - chrome) // 2)
    im_a, _ = _fit(im_a, panel_cap)
    im_b, _ = _fit(im_b, panel_cap)
    if im_b.size != im_a.size:
        im_b = im_b.resize(im_a.size, Image.Resampling.LANCZOS)
    canvas_w = a.shape[1]
    scale = im_a.width / canvas_w
    stacked = False

    font_h = load_font(22)
    font_s = load_font(15)
    font_b = load_font(14)
    font_badge = load_font(13)

    # One crop row per change: was | now, the thing a reviewer actually reads.
    def _row_h(reg: dict) -> int:
        # A very wide bar cannot sit beside its pair without cutting the words.
        if reg["w"] > max(reg["h"], 1) * 8:
            return 168
        return 124

    legend_h = 56 if same or not regions else 28 + sum(_row_h(r) for r in regions) + (22 if omitted else 0)
    body_w = im_a.width * 2 + GAP + PAD * 2
    body_h = im_a.height + 28
    total_h = HEADER_H + body_h + legend_h + PAD
    sheet = Image.new("RGBA", (body_w, total_h), paper)
    draw = ImageDraw.Draw(sheet)

    # Header
    head_bg = (18, 19, 22, 255) if dark else (255, 252, 247, 255)
    head_fg = (244, 241, 234, 255) if dark else (22, 20, 16, 255)
    draw.rectangle([0, 0, body_w, HEADER_H], fill=head_bg)
    draw.text((PAD, 12), title[:80], fill=head_fg, font=font_h)
    meta_line = "  ·  ".join(
        p
        for p in [
            f"scene {info['scene']}" if info["scene"] else "",
            f"theme {theme}",
            f"width {info['width']}" if info["width"] else f"{meta['before_size'][0]}px",
            f"commit {commit}",
        ]
        if p
    )
    draw.text((PAD, 46), meta_line, fill=muted, font=font_s)
    if meta["note"]:
        draw.text((PAD, 66), meta["note"], fill=AMBER, font=font_b)

    y_body = HEADER_H + 12

    def paste_panel(im, ox, oy, label):
        sheet.paste(im, (ox, oy + 22))
        draw.text((ox, oy), label, fill=fg, font=font_s)
        for i, reg in enumerate(regions, start=1):
            _rounded_box(draw, reg, scale, ox, oy + 22, i, font_badge)

    paste_panel(im_a, PAD, y_body, "WAS")
    paste_panel(im_b, PAD + im_a.width + GAP, y_body, "NOW")

    legend_top = HEADER_H + body_h + 8
    draw.line([(PAD, legend_top), (body_w - PAD, legend_top)], fill=muted, width=1)
    if same or not regions:
        banner = "NO VISUAL CHANGE"
        tw = draw.textlength(banner, font=font_h)
        draw.text(((body_w - tw) / 2, legend_top + 16), banner, fill=AMBER, font=font_h)
    else:
        src_a = Image.fromarray(a, "RGB")
        src_b = Image.fromarray(b, "RGB")
        yy = legend_top + 10
        for i, (reg, cap) in enumerate(zip(regions, caps), start=1):
            draw.rounded_rectangle([PAD, yy + 4, PAD + 22, yy + 26], radius=5, fill=AMBER)
            num = str(i)
            tw = draw.textlength(num, font=font_badge)
            draw.text((PAD + (22 - tw) / 2, yy + 6), num, fill=INK, font=font_badge)
            draw.text((PAD + 30, yy + 6), cap[:42], fill=fg, font=font_s)
            draw.text((PAD + 30, yy + 26), f"{reg['w']}×{reg['h']}", fill=muted, font=font_b)
            wide = reg["w"] > max(reg["h"], 1) * 8
            avail = max(240, body_w - PAD - 220)
            if wide:
                draw.text((PAD + 200, yy), "was", fill=muted, font=font_b)
                _paste_crop(sheet, src_a, reg, PAD + 200, yy + 16, avail, 56, "left")
                draw.text((PAD + 200, yy + 76), "now", fill=muted, font=font_b)
                _paste_crop(sheet, src_b, reg, PAD + 200, yy + 92, avail, 56, "left")
            else:
                half = max(160, (avail - 16) // 2)
                draw.text((PAD + 200, yy), "was", fill=muted, font=font_b)
                used = _paste_crop(sheet, src_a, reg, PAD + 200, yy + 18, half, 84, "left")
                nx = PAD + 200 + max(used, 80) + 28
                draw.text((nx, yy), "now", fill=muted, font=font_b)
                _paste_crop(sheet, src_b, reg, nx, yy + 18, half, 84, "left")
            yy += _row_h(reg)
        if omitted:
            draw.text((PAD, yy), f"{omitted} smaller changes omitted", fill=muted, font=font_s)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path, "PNG", optimize=True)
    boxes = [{**r, "caption": caps[i]} for i, r in enumerate(regions)] if regions else []
    out_path.with_suffix(".regions.json").write_text(json.dumps(boxes, indent=2))
    jira = out_path.with_name(out_path.stem + "-jira.jpg")
    write_jira_jpeg(out_path, jira)
    return {
        "out": str(out_path),
        "jira": str(jira),
        "regions": len(regions),
        "captions": caps,
        "identical": bool(same or not regions),
        "note": meta["note"],
        "stacked": stacked,
        "omitted": omitted,
        "scene": info["scene"],
        "theme": theme,
        "width": info["width"],
        "title": title,
        "commit": commit,
        "boxes": boxes,
    }


def write_jira_jpeg(src: Path, dest: Path) -> None:
    im = Image.open(src).convert("RGB")
    w = JIRA_WIDTH
    if im.width > w:
        h = max(1, int(round(im.height * w / im.width)))
        im = im.resize((w, h), Image.Resampling.LANCZOS)
    quality = JIRA_QUALITY
    dest.parent.mkdir(parents=True, exist_ok=True)
    for _ in range(4):
        im.save(dest, "JPEG", quality=quality, optimize=True)
        if dest.stat().st_size <= JIRA_MAX_BYTES or quality <= 35:
            break
        quality -= 8
        if im.width > 1200:
            im = im.resize((1200, max(1, int(im.height * 1200 / im.width))), Image.Resampling.LANCZOS)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="WAS/NOW annotated composite")
    p.add_argument("before")
    p.add_argument("after")
    p.add_argument("out")
    p.add_argument("--title", default=None)
    p.add_argument("--regions", default=None)
    p.add_argument("--theme", default="dark", choices=["dark", "light"])
    args = p.parse_args(argv)
    info = render_composite(
        Path(args.before),
        Path(args.after),
        Path(args.out),
        title=args.title,
        regions_path=Path(args.regions) if args.regions else None,
        theme=args.theme,
    )
    print(json.dumps({k: info[k] for k in ("out", "jira", "regions", "identical", "note", "stacked")}))


if __name__ == "__main__":
    main()
