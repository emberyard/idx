import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * IDX-1183: user-facing text ends in the ellipsis character (U+2026), never three ASCII dots. The round-2 review counted "..." in 20+
 * labels ("Search models...", "Commit...", "Rename chat..."); source already used the glyph there, but a string that grows back is caught here.
 * Comments are blanked, spreads (`...rest`) and git ranges (`a...b`) are not text, and the changelog quotes old wording on purpose.
 */
const ROOT = join(__dirname, '..', '..', '..');
const DIRS = ['apps/renderer/src', 'apps/desktop/src', 'apps/phone/src', 'apps/mobile/src', 'packages/protocol/src', 'packages/adapter-codex/src', 'packages/adapter-gemini/src'];
const SKIP = /(\.test\.tsx?|changelog\.ts|brand-icons\.ts|\.json)$|\/(test|fixtures|__kit__)\//;

function files(dir: string): string[] {
  try { statSync(dir); } catch { return []; }
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : files(p)) : /\.tsx?$/.test(n) && !SKIP.test(p) ? [p] : [];
  });
}
const code = (src: string): string[] => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'));

/** A letter, digit, comma or closing bracket, then three dots, then the end of the string, a space or a tag: a sentence that trails off. */
const TRAIL = /[\p{L}\p{N},)\]]\.\.\.(?=['"`<\s]|\\n|$)/u;
const SPREAD_OR_RANGE = /\.\.\.(?=[A-Za-z_$([{!])/;

describe('ellipsis (IDX-1183): "…" in user-facing text, never "..."', () => {
  it('no string, label or placeholder ends in three ASCII dots', () => {
    const hits: string[] = [];
    for (const d of DIRS) for (const f of files(join(ROOT, d))) {
      code(readFileSync(f, 'utf8')).forEach((line, i) => {
        if (!TRAIL.test(line)) return;
        // `{ ...x }`, `[...a]`, `(...args)` and `a...b` git ranges are code, not copy.
        if (!/['"`]/.test(line) && !/>[^<]*\.\.\./.test(line)) return;
        const text = line.replace(/\$\{[^}]*\}\.\.\.(?=[A-Za-z])/g, '').replace(/\.\.\.(?=[A-Za-z_$([{!])/g, '');
        if (TRAIL.test(text) && !SPREAD_OR_RANGE.test(text.replace(TRAIL, ''))) hits.push(`${relative(ROOT, f)}:${i + 1} ${line.trim().slice(0, 100)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
