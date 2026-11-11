import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ticket 1183 (art direction, guard G1): no decoration creeps back in. Same ratchet style as tokenGuard / typeGuard: a RULES table, a per-file BASELINE that may
 * only shrink (a file that drops below its baseline fails with STALE until the number is lowered), and a self-test. Counts are seeded from the tree on the day the
 * rule was added; every rule a screen job cleans up lowers its baseline.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(SRC, '..', '..', '..');
const walk = (dir: string, ext: RegExp): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p, ext)) : ext.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
});
const sources = [...walk(SRC, /\.(tsx?|css)$/), join(ROOT, 'apps/phone/src/styles.css')];
const text = new Map(sources.map((p) => [relative(ROOT, p), readFileSync(p, 'utf8')]));

/** Rules that apply to every renderer and phone source. `pattern` is global so the count is real. */
export const RULES: Array<[string, RegExp]> = [
  ['gradient used as a fill (mask fades and the checker are allowed)', /(?<!mask-image:\s)(?<!-)(?:repeating-)?(?:linear|radial|conic)-gradient\((?![^)]*(?:transparent, black|var\(--idx-foreground\)))/g],
  ['Tailwind default shadow (use shadow-menu or shadow-dialog)', /(?<![\w-])shadow-(?:sm|md|lg|xl|2xl|inner)(?![\w-])/g],
  ['inset shadow (no inner shadows)', /box-shadow:\s*inset|shadow-\[inset/g],
  ['coloured rail (accent-rail, a thick left border)', /accent-rail|border-[ls]-(?:[2-9]|\[)/g],
  ['uppercase or tracked label', /\buppercase\b|tracking-(?:wide|wider|widest)/g],
  ['bold or semibold decoration', /\bfont-(?:semibold|bold)\b/g],
  ['tinted emphasis background', /\bbg-(?:attn|danger|ok|error|primary)(?:-[a-z]+)?\/\d+/g],
  ['backdrop blur', /backdrop-blur|backdrop-filter:\s*(?!none)/g],
  ['looping pulse', /animate-(?:pulse|pulse-status|loader-breathe)/g],
];

/** file -> rule -> allowed count today. Absent = 0. */
const BASELINE: Record<string, Record<string, number>> = {
  "apps/phone/src/styles.css": { "gradient used as a fill (mask fades and the checker are allowed)": 8, "inset shadow (no inner shadows)": 6, "backdrop blur": 6 },
  "apps/renderer/src/accounts/AddAccountWizard.tsx": { "tinted emphasis background": 1 },
  "apps/renderer/src/accounts/LimitReached.tsx": { "coloured rail (accent-rail, a thick left border)": 1 },
  "apps/renderer/src/approval/CardFrame.tsx": { "tinted emphasis background": 1 },
  "apps/renderer/src/chat/AgentActivity.tsx": { "coloured rail (accent-rail, a thick left border)": 1, "looping pulse": 1 },
  "apps/renderer/src/chat/CommandSteps.tsx": { "tinted emphasis background": 1 },
  "apps/renderer/src/chat/HoldAllow.tsx": { "tinted emphasis background": 3 },
  "apps/renderer/src/chat/StopErrorCard.tsx": { "inset shadow (no inner shadows)": 1 },
  "apps/renderer/src/chat/TurnTag.tsx": { "tinted emphasis background": 1 },
  "apps/renderer/src/chat/risk.ts": { "bold or semibold decoration": 1 },
  "apps/renderer/src/panel/BrowserSideTabs.tsx": { "inset shadow (no inner shadows)": 1 },
  "apps/renderer/src/panel/BrowserView.tsx": { "looping pulse": 1 },
  "apps/renderer/src/panel/DiffLines.tsx": { "coloured rail (accent-rail, a thick left border)": 3 },
  "apps/renderer/src/recall/PastChatViewer.tsx": { "coloured rail (accent-rail, a thick left border)": 1 },
  "apps/renderer/src/settings/Permissions.tsx": { "Tailwind default shadow (use shadow-menu or shadow-dialog)": 1 },
  "apps/renderer/src/settings/PhoneSettings.tsx": { "uppercase or tracked label": 1 },
  "apps/renderer/src/startfailure/RecoveryScreen.tsx": { "coloured rail (accent-rail, a thick left border)": 1 },
  "apps/renderer/src/styles.css": { "gradient used as a fill (mask fades and the checker are allowed)": 2, "inset shadow (no inner shadows)": 5, "backdrop blur": 4, "looping pulse": 2 },
  "apps/renderer/src/ui/Button.tsx": { "tinted emphasis background": 2 },
  "apps/renderer/src/ui/Kbd.tsx": { "tinted emphasis background": 1 },
  "apps/renderer/src/ui/Segmented.tsx": { "inset shadow (no inner shadows)": 2 },
};
const count = (src: string, re: RegExp) => (src.match(re) ?? []).length;

describe('decoration guard', () => {
  it('scans the renderer and the phone styles', () => {
    expect([...text.keys()].some((k) => k.endsWith('apps/renderer/src/styles.css'))).toBe(true);
    expect([...text.keys()].some((k) => k.endsWith('apps/phone/src/styles.css'))).toBe(true);
  });
  it('the self-test sees what it should', () => {
    expect(count('a shadow-lg b shadow-menu c shadow-md', RULES[1]![1])).toBe(2);
    expect(count('box-shadow: inset 0 1px 0 red', RULES[2]![1])).toBe(1);
    expect(count('border-l-2 border-s-4 border-l', RULES[3]![1])).toBe(2);
    expect(count('background-image: linear-gradient(var(--idx-overlay-hover), x)', RULES[0]![1])).toBe(1);
    expect(count('mask-image: linear-gradient(to right, transparent, black 10px)', RULES[0]![1])).toBe(0);
  });
  for (const [name, re] of RULES) {
    it(`${name}: no file grows past its baseline`, () => {
      const grew: string[] = [], stale: string[] = [];
      for (const [file, src] of text) {
        const n = count(src, re), allowed = BASELINE[file]?.[name] ?? 0;
        if (n > allowed) grew.push(`${file}: ${n} (allowed ${allowed})`);
        else if (n < allowed) stale.push(`${file}: ${n} < baseline ${allowed} STALE, lower it`);
      }
      expect([...grew, ...stale]).toEqual([]);
    });
  }
});
