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

  // ticket 565 again (Rahul, 27 Oct; supersedes ticket 639's one header button): no window-opening button anywhere, the right panel
  // header included. The panel's Pop out is a row of the panel menu (⋯ after the tabs, away from Maximize / Close).
  it('no IconButton or Button has a window-opening label, the panel header included', () => {
    const bad: string[] = [];
    for (const { p, text } of all) {
      for (const m of text.matchAll(/<(IconButton|Button)\b[^>]*?\blabel=(\{[^}]*\}|"[^"]*")/g)) if (WINDOW_LABEL.test(m[2]!)) bad.push(`${p}: ${m[0].slice(0, 90)}`);
      for (const m of text.matchAll(/<IconButton\b[^>]*?aria-label=(\{[^}]*\}|"[^"]*")/g)) if (WINDOW_LABEL.test(m[1]!)) bad.push(`${p}: ${m[0].slice(0, 90)}`);
    }
    expect(bad).toEqual([]);
  });

  // IDX-1247 (#1124, DESIGN-V3 "Right panel"): the panel menu moved to the right end of the header (tabs, spacer, ⋯, Maximize, Close).
  // What ticket 565 guards still holds: Pop out is only a row of that menu, never a header button.
  it('the panel\'s Pop out is a row of the panel menu, which sits in the header after the tabs', () => {
    const panel = all.find((f) => f.p.endsWith('panel/RightPanel.tsx'))!.text;
    expect(panel).not.toMatch(/data-panel-pop-out/);
    expect(panel).toMatch(/id: 'pop-out', label: ACTION_COPY\.popOut/);
    // ticket 1265: every pane has this header (its tabs, then ⋯ with Pop out, then expand and close).
    const menuAt = panel.indexOf('<DropdownMenu label={PANES.copy.menu(name)}');
    expect(menuAt).toBeGreaterThan(panel.indexOf('<Tabs label='));
    expect(menuAt).toBeLessThan(panel.indexOf('role="tabpanel"'));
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
