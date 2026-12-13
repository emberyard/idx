import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseVeniceModels, veniceIdOf, VENICE } from '@idx/protocol/config-venice';
import type { ModelInfo } from '@idx/protocol/schemas';
import { VeniceCatalog, type VeniceFetch } from '../src/opencode/venice-catalog.js';

const raw = readFileSync(new URL('./fixtures/venice-models-2026-12-13.json', import.meta.url), 'utf8');
const mi = (value: string): ModelInfo => ({ value, displayName: value });

/** A fake of Venice that refuses anything but the one read-only GET: wrong URL, a body, a key header or a non-GET all throw. */
function fakeVenice(body: string, calls: { n: number }, status = 200): VeniceFetch {
  return async (url, init) => {
    calls.n++;
    if (url !== VENICE.url) throw new Error(`wrong url ${url}`);
    if (Object.keys(init).some((k) => !['signal', 'headers'].includes(k))) throw new Error('only signal and headers are allowed (no method, no body)');
    if (Object.keys(init.headers).some((h) => h.toLowerCase() === 'authorization')) throw new Error('no key is sent');
    return { ok: status === 200, status, text: async () => body };
  };
}
const make = (f: VeniceFetch, clock = { t: 1_000_000 }, allowed = () => true) => ({ clock, cat: new VeniceCatalog({ allowed, now: () => clock.t, fetch: f }) });

describe('parseVeniceModels (captured 2026-12-13 shape)', () => {
  const map = parseVeniceModels(JSON.parse(raw))!;
  it('reads price, privacy tier and the uncensored flag', () => {
    expect(map.get('venice-uncensored-1-2')).toEqual({ inputPerM: 0.2, outputPerM: 0.9, privacy: 'private', uncensored: true });
    expect(map.get('deepseek-v4-1-flash-1017')?.uncensored).toBe(false);
    expect(map.get('gemini-4-carbon')).toMatchObject({ inputPerM: 5, outputPerM: 25, privacy: 'anonymized', uncensored: false });
  });
  it('an end-to-end encrypted model is the e2ee tier, not just private', () => {
    expect(map.get('e2ee-gemma-4-26b-a4b-uncensored-p')).toMatchObject({ privacy: 'e2ee', uncensored: true });
  });
  it('rejects a wrong shape and reads a missing field as not reported, never 0', () => {
    expect(parseVeniceModels({ models: [] })).toBeNull();
    expect(parseVeniceModels('x')).toBeNull();
    const odd = parseVeniceModels({ data: [{ id: 'a', model_spec: { pricing: { input: { usd: 'free' } }, privacy: 'public' } }, { id: 'b' }, { model_spec: {} }, { id: 'c', model_spec: { pricing: { input: { usd: -1 }, output: { usd: 2 } } } }] })!;
    expect(odd.get('a')).toEqual({ inputPerM: null, outputPerM: null, privacy: null, uncensored: false });
    expect(odd.has('b')).toBe(false);
    expect(odd.get('c')).toMatchObject({ inputPerM: null, outputPerM: 2 });
  });
  it('veniceIdOf only reads the venice provider', () => {
    expect(veniceIdOf('venice/glm-5-3-flash-uncensored')).toBe('glm-5-3-flash-uncensored');
    expect(veniceIdOf('opencode/big-pickle')).toBeNull();
    expect(veniceIdOf('venice/')).toBeNull();
  });
});

describe('VeniceCatalog', () => {
  it('joins Venice facts onto venice/* rows only, once per TTL', async () => {
    const calls = { n: 0 };
    const { cat, clock } = make(fakeVenice(raw, calls));
    const out = await cat.join([mi('venice/venice-uncensored-1-2'), mi('opencode/big-pickle'), mi('venice/not-listed')]);
    expect(out[0]!.venice).toEqual({ inputPerM: 0.2, outputPerM: 0.9, privacy: 'private', uncensored: true });
    expect(out[1]!.venice).toBeUndefined();
    expect(out[2]!.venice).toBeUndefined();
    await cat.join([mi('venice/glm-5-3-flash-uncensored')]);
    expect(calls.n).toBe(1);
    clock.t += VENICE.ttlMs + 1;
    await cat.join([mi('venice/glm-5-3-flash-uncensored')]);
    expect(calls.n).toBe(2);
  });
  it('asks nothing when the list has no Venice model, or the Labs switch is off', async () => {
    const calls = { n: 0 };
    await make(fakeVenice(raw, calls)).cat.join([mi('opencode/big-pickle')]);
    const off = await make(fakeVenice(raw, calls), { t: 1 }, () => false).cat.join([mi('venice/venice-uncensored-1-2')]);
    expect(calls.n).toBe(0);
    expect(off[0]!.venice).toBeUndefined();
  });
  it('a failure is not reported (no venice field, never 0), is not retried inside the backoff, and keeps the last good answer', async () => {
    const calls = { n: 0 };
    const bad = make(fakeVenice('nope', calls, 500));
    expect((await bad.cat.join([mi('venice/venice-uncensored-1-2')]))[0]!.venice).toBeUndefined();
    await bad.cat.join([mi('venice/venice-uncensored-1-2')]);
    expect(calls.n).toBe(1);
    const garbage = make(fakeVenice('{"data":"x"}', { n: 0 }));
    expect((await garbage.cat.join([mi('venice/venice-uncensored-1-2')]))[0]!.venice).toBeUndefined();

    const state = { body: raw };
    const c2 = { n: 0 };
    const flaky = make(async (u, i) => fakeVenice(state.body, c2)(u, i));
    await flaky.cat.join([mi('venice/venice-uncensored-1-2')]);
    state.body = 'broken';
    flaky.clock.t += VENICE.ttlMs + 1;
    expect((await flaky.cat.join([mi('venice/venice-uncensored-1-2')]))[0]!.venice?.inputPerM).toBe(0.2);
  });
  it('a thrown fetch is "not reported", not an error', async () => {
    const { cat } = make(async () => { throw new Error('offline'); });
    expect((await cat.join([mi('venice/venice-uncensored-1-2')]))[0]!.venice).toBeUndefined();
  });
});
