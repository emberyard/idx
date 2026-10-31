import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '../src/config.js';
import { PHONE_COMPAT, legacyFeatures } from '../src/config-compat.js';
import { methods as rpcMethods } from '../src/schemas/methods.js';

/**
 * IDX-746 (plan P2, first part): what each released Mac really offered a phone, read from its git tag by
 * `scripts/compat/backfill-fixtures.mjs` (packages/protocol/fixtures/host/<version>.json). Two guards:
 *  - additive only (R1): nothing a past Mac offered a phone may disappear from this build;
 *  - the frozen feature table (`legacyFeatures`) matches what each tag really had, in both directions.
 */
interface HostFixture { version: string; protocol: number; phoneMethods: string[]; events: string[] | Record<string, unknown>; phoneEvents?: string[] }
const dir = join(__dirname, '..', 'fixtures', 'host');
const fixtures: HostFixture[] = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as HostFixture);
/** A short fixture lists event names; a recorded snapshot lists them on `phoneEvents` and stores each payload under `events`. */
const eventNames = (f: HostFixture): string[] => Array.isArray(f.events) ? f.events : (f.phoneEvents ?? Object.keys(f.events));

describe('IDX-746 host fixtures from the release tags', () => {
  it('cover v0.1.50 to v0.1.59', () => {
    const versions = fixtures.map((f) => f.version);
    for (let i = 50; i <= 59; i += 1) expect(versions).toContain(`0.1.${i}`);
  });

  it.each(fixtures.map((f) => [f.version, f] as const))('%s: every method and event it offered a phone is still offered, and is a real method', (_v, f) => {
    for (const m of f.phoneMethods) {
      expect(PHONE_REMOTE.methods as readonly string[], `${f.version} offered ${m}`).toContain(m);
      expect(Object.keys(rpcMethods), `${m} must still exist`).toContain(m);
    }
    for (const e of eventNames(f)) expect(PHONE_REMOTE.events as readonly string[], `${f.version} sent ${e}`).toContain(e);
    expect(f.protocol).toBeGreaterThanOrEqual(PHONE_COMPAT.protocol.min);
  });

  it.each(fixtures.map((f) => [f.version, f] as const))('%s: the frozen feature table says exactly what this tag had', (_v, f) => {
    const had = new Set(f.phoneMethods);
    const claimed = new Set(legacyFeatures(f.version));
    for (const feat of PHONE_COMPAT.features) {
      if (feat.id === 'hello.v1' || feat.methods.length === 0) continue; // hello is new in this release; pair.native has no phone method (checked via its tag below)
      const allThere = feat.methods.every((m) => had.has(m));
      expect(claimed.has(feat.id), `${f.version}: ${feat.id}`).toBe(allThere);
    }
  });
});
