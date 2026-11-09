// IDX-1151: live checks set presence through desktop main's test override (`__idxPresence.override`, IDX_TEST_POWER_HOOK=1), never
// with a host `time.presence` call. Main sends its real sample every 15 s and overwrote the injected one, so live:approvals timed out
// about one run in three on the away answer.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../scripts/live/', import.meta.url);

describe('live checks and presence', () => {
  it('no live script sends time.presence to the host directly', () => {
    const offenders = readdirSync(dir).filter((f) => f.endsWith('.mjs'))
      .filter((f) => /\.call\(\s*['"]time\.presence['"]/.test(readFileSync(new URL(f, dir), 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('live:approvals launches with the presence hook and uses the override', () => {
    const src = readFileSync(new URL('approvals-test.mjs', dir), 'utf8');
    expect(src).toMatch(/IDX_TEST_POWER_HOOK: '1'/);
    expect(src).toMatch(/__idxPresence\.override/);
  });
});
