import { PRODUCT_NAME, WINDOW_TITLE } from '@idx/protocol/config';

/**
 * IDX-159: the titles macOS shows for IDX's windows (Window menu, ⌘`, the Dock's window list). The renderer names each
 * window (project, "Sandbox · name", the chat of a pop-out, the product name); main makes the set usable: blank or
 * "Untitled…" becomes the product name, long titles are cut, and duplicates are numbered in window order ("IDX",
 * "IDX 2") so the Dock never lists two identical rows.
 */
export function finalTitles(rows: ReadonlyArray<{ id: string; title: string }>, productName: string = PRODUCT_NAME, max: number = WINDOW_TITLE.maxChars): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const r of rows) {
    let t = r.title.replace(/\s+/g, ' ').trim();
    if (t === '' || /^untitled\b/i.test(t)) t = productName;
    if (t.length > max) t = `${t.slice(0, max - 1).trimEnd()}…`;
    let candidate = t;
    let n = 2;
    while (taken.has(candidate)) { candidate = `${t} ${n}`; n += 1; }
    taken.add(candidate);
    out.set(r.id, candidate);
  }
  return out;
}
