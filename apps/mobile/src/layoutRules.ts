/**
 * IDX-1354: the phone's layout rules, as pure functions over measured boxes (points, window coordinates). The pictures build measures every kit
 * press target and every fixed bar (src/probe.ts) and checks them here; `scripts/shots.mjs` fails a picture that breaks one. A normal build never runs this.
 */
export interface Box { x: number; y: number; w: number; h: number }
export interface Probed extends Box {
  /** `target`: something to tap. `chrome`: a fixed bar or panel that content scrolls under (nav bar, message box, sheet). `viewport`: a scrolling list's frame. */
  kind: 'target' | 'chrome' | 'viewport';
  id: string;
  label: string;
  /** Extra touch area on the left and right, and above and below (Pressable `hitSlop`). */
  slop: { x: number; y: number };
  /** A row of a list: rows touch by design (as in Settings and Mail), so the gap rule skips row-to-row. */
  row?: boolean;
  /** Part of one control (segments, tabs): neighbours touch by design. */
  group?: string | undefined;
  /** Removes, stops or denies something. */
  danger?: boolean;
  /** A sheet over the screen: while one is up, only what is in it can be touched. */
  modal?: boolean;
  /** The sheets and docks this target is drawn in, outermost first (their ids, joined by `>`). */
  layer?: string | undefined;
  /** A bar that owns only what is drawn in it (its id is in their `layer`), not whatever scrolls behind it. */
  strict?: boolean;
  /** A panel that holds a whole screen (the drawer): it sets the layer, but its lists scroll and it owns none of their rows. */
  container?: boolean;
}
export interface Frame { width: number; height: number; insets: { top: number; bottom: number; left: number; right: number }; keyboard: number }
export interface Finding { kind: 'small-target' | 'close-targets' | 'under-bars' | 'under-keyboard'; id: string; text: string }

/** Apple's minimum touch target. */
export const MIN_TARGET = 44;
/** The least room between two separate targets. */
export const MIN_GAP = 8;
const EPS = 0.5;

const inside = (a: Box, b: Box) => a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.h <= b.y + b.h + EPS;
const meets = (a: Box, b: Box) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
/** Room between two boxes (0 when they touch or overlap). */
export function gap(a: Box, b: Box): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.max(dx, dy);
}
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The findings for one drawn screen. A target inside a fixed bar belongs to it and must sit inside the safe area (not under the status bar, the home
 * indicator or the keyboard). A target in the scrolling content is checked for size and spacing only when it is wholly in view (inside its list's
 * frame, not behind a bar and not past a screen edge), because a row scrolled half out of its list is clipped and is not a finding.
 * A row stacked above or below another target is not "close" to it (a list row under a section's action is how iOS lists are built); side by side it is.
 */
export function checkLayout(items: readonly Probed[], f: Frame): Finding[] {
  const out: Finding[] = [];
  const bottomEdge = f.height - (f.keyboard > 0 ? f.keyboard : f.insets.bottom);
  const safe: Box = { x: 0, y: f.insets.top, w: f.width, h: bottomEdge - f.insets.top };
  const screen: Box = { x: 0, y: 0, w: f.width, h: f.height };
  const chrome = items.filter((i) => i.kind === 'chrome' && i.w > 0 && i.h > 0);
  const viewports = items.filter((i) => i.kind === 'viewport' && i.w > 0 && i.h > 0);
  const targets = items.filter((i) => i.kind === 'target' && i.w > 0 && i.h > 0 && inside(i, screen));
  const inLayer = (t: Probed, id: string) => (t.layer ?? '').split('>').includes(id);
  const ownedBy = (t: Probed) => chrome.find((c) => !c.container && (c.strict ? inLayer(t, c.id) : inside(t, c)));
  const modals = chrome.filter((c) => c.modal);
  // A full-width target is a list row (Settings, Usage, New chat): rows stack edge to edge by design.
  const rowLike = (t: Probed) => !!t.row || t.w >= f.width * 0.6;
  const visible: Probed[] = [];
  const fixed = new Set<Probed>();
  for (const t of targets) {
    if (modals.length > 0 && !modals.some((m) => inLayer(t, m.id))) continue;
    // Drawn in a list that says so (its id is in the target's layer): in view only when wholly inside it, also when the list stands on a sheet.
    if (viewports.some((v) => inLayer(t, v.id) && !inside(t, v))) continue;
    const owner = ownedBy(t);
    if (owner) {
      if (!inside(t, safe)) {
        const under = f.keyboard > 0 && t.y + t.h > bottomEdge + EPS ? 'under-keyboard' : 'under-bars';
        const where = t.y < safe.y ? `top ${r1(t.y)} < safe ${r1(safe.y)}` : `bottom ${r1(t.y + t.h)} > ${f.keyboard > 0 ? 'keyboard' : 'safe'} ${r1(bottomEdge)}`;
        out.push({ kind: under, id: t.id, text: `${t.label || t.id}: ${where}` });
      }
      fixed.add(t);
      visible.push(t);
      continue;
    }
    if (!inside(t, safe)) continue;
    if (chrome.some((c) => meets(t, c))) continue;
    // In a list: only when the list shows all of it. Outside every list: fixed on the screen, always in view.
    if (!viewports.some((v) => inside(t, v)) && viewports.some((v) => meets(t, v))) continue;
    visible.push(t);
  }
  for (const t of visible) {
    const w = t.w + 2 * t.slop.x;
    const h = t.h + 2 * t.slop.y;
    if (w < MIN_TARGET - EPS || h < MIN_TARGET - EPS) out.push({ kind: 'small-target', id: t.id, text: `${t.label || t.id}: ${r1(w)}x${r1(h)} pt` });
  }
  for (let i = 0; i < visible.length; i += 1) {
    for (let j = i + 1; j < visible.length; j += 1) {
      const a = visible[i]!;
      const b = visible[j]!;
      if (inside(a, b) || inside(b, a)) continue;
      if (a.row && b.row) continue;
      if (a.group && a.group === b.group) continue;
      const stacked = a.y + a.h <= b.y + EPS || b.y + b.h <= a.y + EPS;
      if ((rowLike(a) || rowLike(b)) && stacked) continue;
      // A bar's button and the content scrolling past it: how close they are depends on where the list was left.
      if (fixed.has(a) !== fixed.has(b)) continue;
      const g = gap(a, b);
      if (g >= MIN_GAP - EPS) continue;
      const danger = !!a.danger !== !!b.danger;
      out.push({ kind: 'close-targets', id: `${a.id}|${b.id}`, text: `${a.label || a.id} / ${b.label || b.id}: ${r1(g)} pt apart${danger ? ' (destructive next to safe)' : ''}` });
    }
  }
  return out;
}

/** Looks like a file path, a file name or a branch: cut it in the middle, never at its end. */
export function pathLike(s: string): boolean {
  const t = s.trim();
  if (!t || /\s/.test(t)) return false;
  return /[/\\]/.test(t) || /^[\w.-]+\.[a-z0-9]{1,6}$/i.test(t);
}
