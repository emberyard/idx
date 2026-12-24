import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '../src/config.js';
import { plainText, resultDetail, sentences, spokenSummary } from '../src/spoken.js';

/** IDX-674 P0: the spoken-length summary of a finished answer, by rules only. */
describe('spokenSummary', () => {
  it('takes the first sentence, and the second only when the first is short', () => {
    expect(spokenSummary('Done. I fixed the login bug in the session store and added a test. Then I ran the gate.')).toBe('Done. I fixed the login bug in the session store and added a test.');
    const long = 'I rewrote the reconnect logic so a socket that iOS froze is replaced at once, and every screen reloads what it shows.';
    expect(spokenSummary(`${long} The tests pass.`)).toBe(long);
  });

  it('never reads code, tables, links or headings aloud', () => {
    const reply = [
      '## Summary',
      '',
      'Updated `config.ts` and the [gateway](https://github.com/x/y) docs.',
      '',
      '```ts',
      'const secret = 1;',
      '```',
      '',
      '| a | b |',
      '|---|---|',
      'See https://example.com for more.',
    ].join('\n');
    const s = spokenSummary(reply)!;
    expect(s).toBe('Updated config.ts and the gateway docs. See a link for more.');
    expect(s).not.toMatch(/secret|https?:|##|\||`/);
  });

  it('keeps dots inside versions, file names and abbreviations', () => {
    expect(sentences('Shipped 0.1.57 e.g. the phone app. Next is P1.')).toEqual(['Shipped 0.1.57 e.g. the phone app.', 'Next is P1.']);
    expect(spokenSummary('Edited apps/host/src/phone/gateway.ts, then ran it.')).toBe('Edited apps/host/src/phone/gateway.ts, then ran it.');
  });

  it('turns list items into sentences and strips emphasis', () => {
    expect(plainText('What changed:\n- **Bearer** tokens\n- a _new_ screen')).toBe('What changed. Bearer tokens. a new screen.');
    expect(spokenSummary('Changes:\n\n- Added tests\n- Fixed CI')).toBe('Changes. Added tests.');
  });

  it('cuts a very long sentence at a word with an ellipsis', () => {
    const s = spokenSummary(`${'word '.repeat(200)}end.`)!;
    expect(s.length).toBeLessThanOrEqual(PHONE_REMOTE.results.spoken.maxChars);
    expect(s.endsWith('…')).toBe(true);
    expect(s).not.toMatch(/\s…$/);
  });

  it('says nothing for an empty or code-only reply', () => {
    expect(spokenSummary('')).toBeNull();
    expect(spokenSummary(null)).toBeNull();
    expect(spokenSummary('```\nls -la\n```')).toBeNull();
  });
});

describe('resultDetail (IDX-746 P7)', () => {
  const reply = [
    'The hero used `object-fit: cover` with a centre focus.',
    '',
    '- It now uses a focal point at 50% / 28% because faces were cut off on phones.',
    '- Added a test that loads three widths.',
    '- Not done: the OG image still uses the old crop.',
    '',
    'Should I change the OG image too?',
  ].join('\n');

  it('sorts the reply\'s own sentences into happened / why / not done and keeps the closing question apart', () => {
    const d = resultDetail(reply);
    expect(d.notDone).toEqual(['Not done: the OG image still uses the old crop.']);
    expect(d.why).toEqual(['It now uses a focal point at 50% / 28% because faces were cut off on phones.']);
    expect(d.happened).toEqual(['The hero used object-fit: cover with a centre focus.', 'Added a test that loads three widths.']);
    expect(d.question).toBe('Should I change the OG image too?');
  });

  it('checks: the last run of each kind wins, other commands are not checks, an unfinished call is listed as unproven', () => {
    const d = resultDetail('Done.', [
      { command: 'pnpm test -- --maxWorkers=3', result: { failed: true } },
      { command: 'git status', result: { failed: false } },
      { command: 'pnpm test', result: { failed: false } },
      { command: 'pnpm typecheck', result: { failed: true } },
      { command: 'pnpm --dir apps/x build', result: { failed: false } },
    ]);
    expect(d.checks).toEqual([{ id: 'tests', label: 'Tests', ok: true }, { id: 'types', label: 'Types', ok: false }, { id: 'build', label: 'Build', ok: true }]);
    expect(d.question).toBeNull();
  });

  it('is empty, not invented, for no reply; caps the lists and each item', () => {
    expect(resultDetail(null)).toEqual({ happened: [], why: [], notDone: [], question: null, checks: [], unproven: [] });
    const many = Array.from({ length: 20 }, (_, i) => `- Step ${i} done.`).join('\n');
    expect(resultDetail(many).happened).toHaveLength(PHONE_REMOTE.results.detail.maxItems);
    const long = resultDetail(`${'word '.repeat(120)}.`).happened[0]!;
    expect(long.length).toBeLessThanOrEqual(PHONE_REMOTE.results.detail.itemChars);
  });
});
