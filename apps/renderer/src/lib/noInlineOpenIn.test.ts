import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ticket 565: an "open in new window / tab" button beside a row, a header or a panel was clicked by mistake and broke the flow. That
 * action lives in a menu (the row's ⋯ / right-click, the chat-actions builder, the place menu), ⌘-click, drag-out, ⌘K and its shortcut.
 * This guard reads the renderer source: no IconButton / Button carries a window-opening label, and RowActions has no such prop.
 */
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) && !/\.test\./.test(f) ? [p] : [];
});
const WINDOW_LABEL = /(OPEN_NEW_WINDOW|OPEN_OWN_WINDOW|openNewWindow|popOut|Pop out|Open in new (window|tab)|new window)/i;

describe('ticket 565: no inline open-in-new-window button', () => {
  const all = files(src).map((p) => ({ p, text: readFileSync(p, 'utf8') }));

  // ticket 639 (menus audit S3, ticket 530 "one place for Pop out"): the right panel's header carries the panel's ONE Pop out, the same
  // place on every tab, kept apart from Maximize and Close by a gap. It replaced four menus (Files, Diff, Terminal ⋯, Browser ⋯ row).
  // It is the only allowed one; rows, chat headers and toolbars still have none.
  const ALLOWED = ['panel/RightPanel.tsx'];
  it('no IconButton or Button has a window-opening label (except the panel header\'s one Pop out)', () => {
    const bad: string[] = [];
    for (const { p, text } of all.filter((f) => !ALLOWED.some((a) => f.p.endsWith(a)))) {
      for (const m of text.matchAll(/<(IconButton|Button)\b[^>]*?\blabel=(\{[^}]*\}|"[^"]*")/g)) if (WINDOW_LABEL.test(m[2]!)) bad.push(`${p}: ${m[0].slice(0, 90)}`);
      for (const m of text.matchAll(/<IconButton\b[^>]*?aria-label=(\{[^}]*\}|"[^"]*")/g)) if (WINDOW_LABEL.test(m[1]!)) bad.push(`${p}: ${m[0].slice(0, 90)}`);
    }
    expect(bad).toEqual([]);
  });

  it('the panel header has exactly one Pop out button, with a gap before Maximize', () => {
    const panel = all.find((f) => f.p.endsWith('panel/RightPanel.tsx'))!.text;
    const hits = [...panel.matchAll(/<IconButton\b[^>]*?\blabel=\{ACTION_COPY\.popOut\}[^>]*>/g)];
    expect(hits).toHaveLength(1);
    expect(hits[0]![0]).toMatch(/className="mr-2"/);
  });

  it('RowActions takes no window-opening prop', () => {
    const row = all.find((f) => f.p.endsWith('sidebar/RowActions.tsx'))!;
    expect(row.text).not.toMatch(/onOpenWindow|openWindowLabel|ExternalLink/);
    expect(all.filter((f) => /onOpenWindow=/.test(f.text)).map((f) => f.p)).toEqual([]);
  });

  it('the places that used to carry one still offer the action in a menu', () => {
    for (const [file, needle] of [
      ['shell/placeMenu.ts', 'openNewWindow'], ['chat/chatActions.ts', 'popOut'],
    ] as const) expect(readFileSync(join(src, file), 'utf8')).toContain(needle);
  });
});
