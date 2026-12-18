import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ticket 1806: an empty list says so with the kit EmptyState (page / compact), never a hand-written <p>{X.empty}</p>. A ratchet: the lines below are
// the ones still to convert; a new file may not appear and a count may not grow. Lower a count (or delete the line) when one is converted.
const LINE = /<p\b[^>]*>\{[A-Za-z_.]*\.(?:empty\w*|none\w*|nothing\w*|emptyTitle|emptyBody)\}<\/p>/g;
const BASELINE: Record<string, number> = {
  'sidebar/PinnedSection.tsx': 1, 'sidebar/OtherProjects.tsx': 1, 'settings/ApprovalSettings.tsx': 1, 'settings/Devices.tsx': 1, 'settings/RunWatchRows.tsx': 1,
  'panel/BrowserReports.tsx': 2, 'chat/EmptyThreadTitle.tsx': 1, 'chat/WorktreeDialogs.tsx': 1, 'shell/TilesView.tsx': 1, 'activity/UsageTab.tsx': 1,
  'setup/FirstRunSetup.tsx': 1, 'details/ItemViews.tsx': 1, 'info/OverviewTab.tsx': 1, 'info/OutputsTab.tsx': 1, 'accounts/ClaudeSignInsOnMac.tsx': 1,
  'lessons/Lessons.tsx': 1, 'browse/AllChatsPage.tsx': 1, 'ship/CommitSheet.tsx': 1,
};
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'node_modules') walk(p, out); } else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p);
  }
  return out;
}
describe('hand-written empty lines (ticket 1806)', () => {
  const found: Record<string, number> = {};
  for (const f of walk(ROOT)) {
    const n = (readFileSync(f, 'utf8').match(LINE) ?? []).length;
    if (n > 0) found[relative(ROOT, f)] = n;
  }
  it('no new hand-written empty line; none grows', () => {
    const bad = Object.entries(found).filter(([f, n]) => n > (BASELINE[f] ?? 0)).map(([f, n]) => `${f}: ${n} (allowed ${BASELINE[f] ?? 0}), use EmptyState`);
    expect(bad).toEqual([]);
  });
  it('a converted file is removed from the baseline', () => {
    const stale = Object.keys(BASELINE).filter((f) => (found[f] ?? 0) < BASELINE[f]!);
    expect(stale).toEqual([]);
  });
});
