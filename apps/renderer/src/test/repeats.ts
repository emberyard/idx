/**
 * IDX-230: "the same words twice on one screen" as a testable fact. Returns every visible text string (3+ letters) that occurs
 * more than once among the given regions. sr-only / aria-hidden text, SVG, tooltips and key caps are not text on the screen.
 * The live twin is REPEATS in scripts/live/display-check.mjs (the real renderer, the real layout).
 */
export function repeatedTexts(...roots: (Element | null | undefined)[]): string[] {
  const seen = new Map<string, number>();
  const done = new Set<Element>();
  for (const root of roots) {
    if (!root || done.has(root)) continue;
    done.add(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      const p = n.parentElement;
      if (t.length < 3 || !/[A-Za-z]{3}/.test(t) || !p || p.closest('.sr-only, svg, [aria-hidden=true], [role=tooltip], kbd, textarea, [hidden]')) continue;
      seen.set(t, (seen.get(t) ?? 0) + 1);
    }
  }
  return [...seen].filter(([, n]) => n > 1).map(([t, n]) => `${t} x${n}`);
}
