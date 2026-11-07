"""WAS/NOW change regions for review composites.

Coordinates are pixels of the original before image, top-left origin.
Detection runs on a downscaled copy so a 4K pair stays cheap, then boxes
are mapped back. Captions and the composite live in annotate_render.py.
"""

from __future__ import annotations

import numpy as np

# A pixel counts when the largest channel delta exceeds this. Antialiased
# fringes sit under it, or fail the local-mean check below.
DEFAULT_TOLERANCE = 28
# Working long-edge for the mask. Boxes are scaled back to source pixels.
WORK_EDGE = 720
MIN_AREA_FRAC = 0.0012
MIN_AREA_PX = 360
MERGE_GAP_FRAC = 0.028
DILATE_PX_AT_WORK = 2
MAX_REGIONS = 8


def _to_rgb(arr: np.ndarray) -> np.ndarray:
    if arr.ndim == 2:
        arr = np.stack([arr, arr, arr], axis=-1)
    if arr.shape[-1] == 4:
        arr = arr[..., :3]
    return np.ascontiguousarray(arr)


def align_top_left(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
    """Paste both images at (0, 0) on a shared canvas. Extra strip is noted."""
    a = _to_rgb(a)
    b = _to_rgb(b)
    ha, wa = a.shape[:2]
    hb, wb = b.shape[:2]
    H, W = max(ha, hb), max(wa, wb)
    canvas_a = np.zeros((H, W, 3), dtype=np.uint8)
    canvas_b = np.zeros((H, W, 3), dtype=np.uint8)
    canvas_a[:ha, :wa] = a
    canvas_b[:hb, :wb] = b
    # Uncovered strip should read as a change, not as black-on-black.
    if ha < H or wa < W:
        canvas_a[ha:, :] = 255
        canvas_a[:, wa:] = 255
    if hb < H or wb < W:
        canvas_b[hb:, :] = 0
        canvas_b[:, wb:] = 0
    note = None
    if (ha, wa) != (hb, wb):
        note = f"size mismatch {wa}x{ha} vs {wb}x{hb}; aligned top-left"
    return canvas_a, canvas_b, {
        "note": note,
        "before_size": (wa, ha),
        "after_size": (wb, hb),
        "canvas": (W, H),
    }


def _box_mean(diff: np.ndarray, radius: int) -> np.ndarray:
    """Mean of a square window. Integral image, edges clamped by padding."""
    r = radius
    padded = np.pad(diff.astype(np.float32), r, mode="edge")
    integ = np.pad(padded, ((1, 0), (1, 0)), mode="constant")
    integ = np.cumsum(np.cumsum(integ, axis=0), axis=1)
    k = 2 * r + 1
    y0 = np.arange(diff.shape[0])
    x0 = np.arange(diff.shape[1])
    # windows covering [y, y+k) in the padded integral (which has +1 offset)
    Y1 = y0 + k
    X1 = x0 + k
    Y0 = y0
    X0 = x0
    total = (
        integ[np.ix_(Y1, X1)]
        - integ[np.ix_(Y0, X1)]
        - integ[np.ix_(Y1, X0)]
        + integ[np.ix_(Y0, X0)]
    )
    return total / float(k * k)


def change_mask(before: np.ndarray, after: np.ndarray, tolerance: int = DEFAULT_TOLERANCE) -> np.ndarray:
    """Boolean mask. Drops antialias speckle: a hot pixel whose neighbourhood is quiet."""
    diff = np.max(np.abs(before.astype(np.int16) - after.astype(np.int16)), axis=2)
    local = _box_mean(diff, 1)
    return (diff > tolerance) & (local > tolerance * 0.55)


def _resample_mask(mask: np.ndarray, edge: int) -> tuple[np.ndarray, float]:
    """Max-pool so any changed pixel survives. scale is source pixels per work pixel."""
    h, w = mask.shape
    long = max(h, w)
    if long <= edge:
        return mask, 1.0
    factor = int(np.ceil(long / float(edge)))
    ph = ((h + factor - 1) // factor) * factor
    pw = ((w + factor - 1) // factor) * factor
    padded = np.zeros((ph, pw), dtype=bool)
    padded[:h, :w] = mask
    nh, nw = ph // factor, pw // factor
    small = padded.reshape(nh, factor, nw, factor).max(axis=(1, 3))
    return small, 1.0 / factor


def _dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    if radius <= 0:
        return mask
    h, w = mask.shape
    padded = np.pad(mask, radius, mode="constant", constant_values=False)
    out = np.zeros_like(mask)
    r = radius
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy > r * r + r:
                continue
            out |= padded[r + dy : r + dy + h, r + dx : r + dx + w]
    return out


def _components(mask: np.ndarray) -> list[tuple[int, int, int, int, int]]:
    """Return (x, y, w, h, area) in mask pixels. 4-connected union-find on runs."""
    h, w = mask.shape
    parent: dict[tuple[int, int], tuple[int, int]] = {}

    def find(p):
        while parent[p] != p:
            parent[p] = parent[parent[p]]
            p = parent[p]
        return p

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    # Horizontal runs, then union with the previous row's overlapping runs.
    prev: list[tuple[int, int, int]] = []  # x0, x1, id-as-index stored via parent key (y, run)
    # We key nodes by (row, x0).
    for y in range(h):
        row = mask[y]
        runs: list[tuple[int, int]] = []
        x = 0
        while x < w:
            if not row[x]:
                x += 1
                continue
            x1 = x + 1
            while x1 < w and row[x1]:
                x1 += 1
            runs.append((x, x1))
            x = x1
        curr_keys = []
        for x0, x1 in runs:
            key = (y, x0)
            parent[key] = key
            curr_keys.append((x0, x1, key))
            for px0, px1, pkey in prev:
                if x0 < px1 and px0 < x1:
                    union(key, pkey)
        prev = curr_keys

    boxes: dict[tuple[int, int], list[int]] = {}
    for y in range(h):
        row = mask[y]
        xs = np.flatnonzero(row)
        if xs.size == 0:
            continue
        # Walk runs again to attribute area. Cheap: one find per run start.
        x = 0
        while x < w:
            if not row[x]:
                x += 1
                continue
            x1 = x + 1
            while x1 < w and row[x1]:
                x1 += 1
            root = find((y, x))
            acc = boxes.get(root)
            if acc is None:
                boxes[root] = [x, y, x1 - 1, y, x1 - x]
            else:
                acc[0] = min(acc[0], x)
                acc[1] = min(acc[1], y)
                acc[2] = max(acc[2], x1 - 1)
                acc[3] = max(acc[3], y)
                acc[4] += x1 - x
            x = x1
    out = []
    for x0, y0, x1, y1, area in boxes.values():
        out.append((x0, y0, x1 - x0 + 1, y1 - y0 + 1, area))
    return out


def _merge_boxes(boxes: list[tuple[int, int, int, int]], gap: int) -> list[tuple[int, int, int, int]]:
    """boxes are (x, y, w, h). Merge while any pair is within `gap` pixels."""
    rects = [list(b) for b in boxes]
    changed = True
    while changed and len(rects) > 1:
        changed = False
        used = [False] * len(rects)
        nxt = []
        for i, a in enumerate(rects):
            if used[i]:
                continue
            ax, ay, aw, ah = a
            ax2, ay2 = ax + aw, ay + ah
            merged = [ax, ay, aw, ah]
            for j in range(i + 1, len(rects)):
                if used[j]:
                    continue
                bx, by, bw, bh = rects[j]
                bx2, by2 = bx + bw, by + bh
                if ax2 + gap < bx or bx2 + gap < ax or ay2 + gap < by or by2 + gap < ay:
                    continue
                # expand merged (in original a-space, then recompute)
                nx = min(merged[0], bx)
                ny = min(merged[1], by)
                nx2 = max(merged[0] + merged[2], bx2)
                ny2 = max(merged[1] + merged[3], by2)
                merged = [nx, ny, nx2 - nx, ny2 - ny]
                used[j] = True
                changed = True
            used[i] = True
            nxt.append(tuple(merged))
            ax, ay, aw, ah = merged
            ax2, ay2 = ax + aw, ay + ah
        rects = [list(r) for r in nxt]
    return [tuple(int(v) for v in r) for r in rects]


def _cap(boxes: list[tuple[int, int, int, int]], cap: int) -> list[tuple[int, int, int, int]]:
    """Keep the largest boxes. Fold the rest into the nearest survivor."""
    if len(boxes) <= cap:
        return boxes
    ranked = sorted(boxes, key=lambda b: b[2] * b[3], reverse=True)
    keep = ranked[:cap]
    rest = ranked[cap:]

    def center(b):
        return b[0] + b[2] / 2, b[1] + b[3] / 2

    keep_m = [list(b) for b in keep]
    for b in rest:
        cx, cy = center(b)
        best = min(
            range(len(keep_m)),
            key=lambda i: (keep_m[i][0] + keep_m[i][2] / 2 - cx) ** 2
            + (keep_m[i][1] + keep_m[i][3] / 2 - cy) ** 2,
        )
        k = keep_m[best]
        nx = min(k[0], b[0])
        ny = min(k[1], b[1])
        nx2 = max(k[0] + k[2], b[0] + b[2])
        ny2 = max(k[1] + k[3], b[1] + b[3])
        keep_m[best] = [nx, ny, nx2 - nx, ny2 - ny]
    return [tuple(int(v) for v in b) for b in keep_m]


class RegionList(list):
    """A list of boxes plus how many smaller blobs were dropped to stay under the cap."""

    omitted: int = 0


def _boxes_from_mask(mask: np.ndarray, min_area: int, max_regions: int) -> tuple[list[tuple[int, int, int, int]], int]:
    if not mask.any():
        return [], 0
    small, scale = _resample_mask(mask, WORK_EDGE)
    small = _dilate(small, DILATE_PX_AT_WORK if scale < 1 else 1)
    comps = _components(small)
    H, W = mask.shape
    min_work = max(8, int(min_area * scale * scale))
    gap = max(3, int(MERGE_GAP_FRAC * max(small.shape)))
    raw = []
    for x, y, w, h, area in comps:
        if area < min_work and (w * h) < min_work:
            continue
        raw.append((x, y, w, h))
    merged = _merge_boxes(raw, gap)
    omitted = max(0, len(merged) - max_regions)
    # Drop the smallest. Folding them into a neighbour made one honest speck
    # into a box around half the screen.
    if omitted:
        merged = sorted(merged, key=lambda b: b[2] * b[3], reverse=True)[:max_regions]
    inv = 1.0 / scale
    mapped = []
    for x, y, w, h in merged:
        X = int(round(x * inv))
        Y = int(round(y * inv))
        X2 = int(round((x + w) * inv))
        Y2 = int(round((y + h) * inv))
        X = max(0, min(W - 1, X))
        Y = max(0, min(H - 1, Y))
        X2 = max(X + 1, min(W, X2))
        Y2 = max(Y + 1, min(H, Y2))
        mapped.append((X, Y, X2 - X, Y2 - Y))
    mapped.sort(key=lambda b: (b[1] // max(1, H // 12), b[0]))
    return mapped, omitted


def diff_regions(
    before: np.ndarray,
    after: np.ndarray,
    *,
    tolerance: int = DEFAULT_TOLERANCE,
    max_regions: int = MAX_REGIONS,
    min_area: int | None = None,
) -> RegionList:
    """Changed rectangles in original pixels, top-left aligned.

    Content is compared only on the overlapping rectangle. A size difference
    becomes its own strip (the extra width, the extra height), so a taller
    shot does not draw one box around the whole frame.
    """
    a = _to_rgb(before)
    b = _to_rgb(after)
    ha, wa = a.shape[:2]
    hb, wb = b.shape[:2]
    oh, ow = min(ha, hb), min(wa, wb)
    if min_area is None:
        min_area = max(MIN_AREA_PX, int(MIN_AREA_FRAC * ow * oh))
    mapped, omitted = _boxes_from_mask(change_mask(a[:oh, :ow], b[:oh, :ow], tolerance), min_area, max_regions)
    regions = RegionList({"x": int(x), "y": int(y), "w": int(w), "h": int(h)} for x, y, w, h in mapped)
    W, H = max(wa, wb), max(ha, hb)
    if wa != wb and W - ow >= 4:
        regions.append({"x": ow, "y": 0, "w": W - ow, "h": H, "caption": "Only in the wider image"})
    if ha != hb and H - oh >= 4:
        regions.append({"x": 0, "y": oh, "w": W, "h": H - oh, "caption": "Only in the taller image"})
    regions.omitted = omitted
    return regions


def images_identical(before: np.ndarray, after: np.ndarray, tolerance: int = DEFAULT_TOLERANCE) -> bool:
    a = _to_rgb(before)
    b = _to_rgb(after)
    if a.shape[:2] != b.shape[:2]:
        return False
    return not change_mask(a, b, tolerance).any()
