// IDX-412: the safety prefs (Trust levels, Bypass) live in the host database. A live harness must set them through the host
// (`safety.set` / `safety.import`, or session RPCs with an explicit permissionMode), never by writing them into localStorage.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../../../scripts/live/', import.meta.url);
const KEYS = ['trustByProject', 'bypassConfirmed', 'alwaysBypass', 'alwaysBypassIntroduced'];

describe('live harnesses and the safety prefs (IDX-412)', () => {
  it('no harness seeds a safety key through idx.prefs / localStorage', () => {
    const offenders: string[] = [];
    for (const f of readdirSync(DIR).filter((n) => /\.(mjs|cjs|js)$/.test(n))) {
      const src = readFileSync(new URL(f, DIR), 'utf8');
      if (!src.includes('localStorage')) continue;
      for (const line of src.split('\n')) if (line.includes('localStorage') && KEYS.some((k) => line.includes(k))) offenders.push(`${f}: ${line.trim().slice(0, 100)}`);
    }
    expect(offenders).toEqual([]);
  });
});
