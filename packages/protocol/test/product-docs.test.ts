import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(fileURLToPath(new URL('../../..', import.meta.url)));
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const PACK = [
  'docs/FEATURES.md',
  'docs/MILESTONES.md',
  'docs/DECISIONS.md',
  'docs/review/README.md',
  'docs/review/REVIEW-desktop.md',
  'docs/review/REVIEW-phone.md',
  'docs/review/REVIEW-PRS-batch1.md',
  'docs/review/FIX-PLAN.md',
  'docs/review/PR-OVERLAP.md',
];

describe('product docs pack', () => {
  it('does not mark the new-chat place row as wired', () => {
    const features = read('docs/FEATURES.md');
    const section = features.split('## New chat')[1]?.split('## Chats/sessions')[0] ?? '';
    const where = section.split('\n').find((line) => line.startsWith('| Where row'));
    expect(where, 'Where row is missing').toBeTruthy();
    expect(where).not.toContain('✅ done');
    expect(where).toContain('not mounted');
  });

  it('keeps the 11 and 12 Nov Bypass rulings superseded', () => {
    const decisions = read('docs/DECISIONS.md');
    const rows = decisions.split('\n').filter((line) => line.startsWith('| 11 Nov') || line.startsWith('| 12 Nov'));
    const red = rows.filter((line) => /quiet red chip|Red means stop/.test(line));
    expect(red.length).toBeGreaterThanOrEqual(2);
    for (const row of red) expect(row).toContain('Superseded 18 Nov (no red Bypass)');
  });

  it('does not commit a machine path or a handoff file name', () => {
    const blob = PACK.map(read).join('\n');
    expect(blob).not.toMatch(/Library\/Caches/);
    expect(blob).not.toMatch(/HANDOFF-/);
    expect(blob).not.toMatch(/~\//);
    expect(blob).not.toMatch(/real-app-m0\.mjs/);
    expect(blob).not.toMatch(/phone-shots\.mjs/);
  });
});
