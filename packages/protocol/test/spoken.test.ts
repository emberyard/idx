import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '../src/config.js';
import { plainText, sentences, spokenSummary } from '../src/spoken.js';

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
