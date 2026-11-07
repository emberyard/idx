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


def captions_for(regions: list[dict], auto_caps: list[str] | None) -> list[str]:
    out = []
    for i, r in enumerate(regions):
        if r.get("caption"):
            out.append(r["caption"])
        elif auto_caps and i < len(auto_caps):
            out.append(auto_caps[i])
        else:
            out.append(f"Changed area {i + 1} ({r['x']},{r['y']},{r['w']},{r['h']})")
    return out


def _fit(im: Image.Image, max_w: int) -> tuple[Image.Image, float]:
    if im.width <= max_w:
        return im, 1.0
    scale = max_w / im.width
    nh = max(1, int(round(im.height * scale)))
    return im.resize((max_w, nh), Image.Resampling.LANCZOS), scale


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
    draw.rounded_rectangle(rect, radius=radius, outline=INK, width=max(3, int(4 * max(scale, 0.5))))
    draw.rounded_rectangle(rect, radius=radius, outline=WHITE, width=max(2, int(2 * max(scale, 0.5))))
    draw.rounded_rectangle(rect, radius=radius, outline=AMBER, width=max(2, int(2 * max(scale, 0.5))))
    badge = 22
    bx0, by0 = rect[0], max(oy, rect[1] - badge - 2)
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
    caps = captions_for(regions, auto_caps)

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
    # Side by side while the pair fits in 2400px. Wider pairs stack, and each
    # panel is still capped so a 4K shot does not become a giant file.
    chrome = PAD * 2 + GAP
    native_pair = im_a.width * 2 + chrome
    stacked = native_pair > COMPOSITE_SIDE_LIMIT
    panel_cap = PANEL_MAX if stacked else min(PANEL_MAX, (COMPOSITE_SIDE_LIMIT - chrome) // 2)
    im_a, _ = _fit(im_a, panel_cap)
    im_b, _ = _fit(im_b, panel_cap)
    if im_b.size != im_a.size:
        im_b = im_b.resize(im_a.size, Image.Resampling.LANCZOS)
    canvas_w = a.shape[1]
    scale = im_a.width / canvas_w

    font_h = load_font(22)
    font_s = load_font(15)
    font_b = load_font(14)
    font_badge = load_font(13)

    legend_h = LEGEND_ROW * max(1, len(caps)) + 16
    if same:
        legend_h = 64
    if stacked:
        body_w = im_a.width + PAD * 2
        body_h = im_a.height * 2 + GAP + 28
    else:
        body_w = im_a.width * 2 + GAP + PAD * 2
        body_h = im_a.height + 28
    total_h = HEADER_H + body_h + legend_h + PAD
    sheet = Image.new("RGBA", (body_w, total_h), paper)
    draw = ImageDraw.Draw(sheet)

    # Header
    draw.rectangle([0, 0, body_w, HEADER_H], fill=(16, 17, 20, 255) if dark else (28, 27, 24, 255))
    draw.text((PAD, 12), title[:80], fill=(255, 248, 235, 255), font=font_h)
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
    draw.text((PAD, 46), meta_line, fill=(210, 196, 160, 255), font=font_s)
    if meta["note"]:
        draw.text((PAD, 66), meta["note"], fill=AMBER, font=font_b)

    y_body = HEADER_H + 12

    def paste_panel(im, ox, oy, label):
        sheet.paste(im, (ox, oy + 22))
        draw.text((ox, oy), label, fill=fg, font=font_s)
        for i, reg in enumerate(regions, start=1):
            _rounded_box(draw, reg, scale, ox, oy + 22, i, font_badge)

    if stacked:
        paste_panel(im_a, PAD, y_body, "WAS")
        paste_panel(im_b, PAD, y_body + 22 + im_a.height + GAP, "NOW")
    else:
        paste_panel(im_a, PAD, y_body, "WAS")
        paste_panel(im_b, PAD + im_a.width + GAP, y_body, "NOW")

    legend_top = total_h - legend_h
    draw.line([(PAD, legend_top), (body_w - PAD, legend_top)], fill=muted, width=1)
    if same or not regions:
        banner = "NO VISUAL CHANGE"
        tw = draw.textlength(banner, font=font_h)
        draw.text(((body_w - tw) / 2, legend_top + 16), banner, fill=AMBER, font=font_h)
    else:
        yy = legend_top + 8
        for i, cap in enumerate(caps, start=1):
            draw.rounded_rectangle([PAD, yy, PAD + 20, yy + 20], radius=4, fill=AMBER)
            draw.text((PAD + 6, yy + 2), str(i), fill=INK, font=font_badge)
            draw.text((PAD + 28, yy + 2), cap[:140], fill=fg, font=font_s)
            yy += LEGEND_ROW

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path, "PNG", optimize=True)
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
        "scene": info["scene"],
        "theme": theme,
        "width": info["width"],
        "title": title,
        "commit": commit,
        "boxes": [{**r, "caption": caps[i]} for i, r in enumerate(regions)] if regions else [],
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
