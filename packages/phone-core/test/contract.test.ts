import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE, PROTOCOL_VERSION } from '@idx/protocol/config';
import { COMPAT_CONTRACT, PHONE_COMPAT, compareVersions, featureOfMethod, legacyFeatures } from '@idx/protocol/config-compat';
import { sample, samples, snapshotOf, validate, type JsonSchema, type ProtocolSnapshot } from '@idx/protocol/compat-snapshot';
import { RpcError, RpcErrorCode, encodeError, encodeNotification, encodeResult, decodeFrame, type WebSocketLike } from '@idx/protocol/rpc';
import { events, methods } from '@idx/protocol/schemas';
import { Connection, type AppIdentity } from '../src/index.ts';
import { shapeWireForPhone } from '../../../apps/host/src/phone/old-phone-wire.ts';

/**
 * IDX-746 P2 (plan §6): contract tests across versions, pure Node (no simulator, no network).
 *  A. the CURRENT phone-core client against the last `COMPAT_CONTRACT.window` recorded Macs (fake Macs replayed from the snapshots);
 *  B. the last releases' phones (their recorded decoders and the requests they send) against the CURRENT host's schemas.
 */

const dir = join(fileURLToPath(new URL('../../protocol', import.meta.url)), COMPAT_CONTRACT.dir);
const recorded = (): ProtocolSnapshot[] =>
  readdirSync(dir).filter((f) => /^\d+\.\d+\.\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ProtocolSnapshot)
    .sort((a, b) => compareVersions(a.version, b.version));
const windowed = (): ProtocolSnapshot[] => recorded().slice(-COMPAT_CONTRACT.window);
const withPhone = (): ProtocolSnapshot[] => windowed().filter((s) => s.phoneMethods.length > 0);

const current = (): ProtocolSnapshot => snapshotOf({ version: '99.0.0', protocol: PROTOCOL_VERSION, phoneMethods: PHONE_REMOTE.methods, phoneEvents: PHONE_REMOTE.events, methods, events });
const APP: AppIdentity = { client: 'native', appVersion: '0.1.60' };

/** A Mac that answers like the recorded release did: its allow-list, its result shapes, Forbidden for the rest (what its gateway sent). */
class FakeMac implements WebSocketLike {
  readyState = 0;
  readonly calls: string[] = [];
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  private turn = 0;
  constructor(private readonly snap: ProtocolSnapshot, private readonly hello = false) {}
  send(raw: string): void {
    const d = decodeFrame(raw);
    if (!d || d.kind !== 'request') return;
    const { id, method } = d.frame;
    this.calls.push(method);
    queueMicrotask(() => this.reply(id, method));
  }
  private reply(id: number, method: string): void {
    const out = (data: string): void => { for (const f of this.l.message ?? []) f({ data }); };
    // A recorded release that has the handshake answers it as that release did (its own version and frozen features), not with a schema sample.
    if (method === 'host.hello' && (this.hello || this.snap.phoneMethods.includes('host.hello'))) {
      const features = this.hello ? PHONE_COMPAT.features.map((f) => f.id) : legacyFeatures(this.snap.version);
      out(encodeResult(id, { hostVersion: this.snap.version, protocol: { current: PHONE_COMPAT.protocol.current, min: PHONE_COMPAT.protocol.min }, features, methods: [...this.snap.phoneMethods], events: [...this.snap.phoneEvents], deprecated: [] }));
      return;
    }
    if (method === 'host.version') { out(encodeResult(id, { version: this.snap.version, protocol: this.snap.protocol })); return; }
    const spec = this.snap.methods[method];
    if (!this.snap.phoneMethods.includes(method) || !spec) { out(encodeError(id, new RpcError(RpcErrorCode.Forbidden, 'This is not available from a phone.'))); return; }
    const all = samples(spec.result);
    this.turn += 1;
    out(encodeResult(id, all[this.turn % all.length]));
  }
  notify(event: string, payload: unknown): void { for (const f of this.l.message ?? []) f({ data: encodeNotification(event, payload) }); }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
async function connect(snap: ProtocolSnapshot, hello = false): Promise<{ c: Connection; mac: FakeMac }> {
  let mac!: FakeMac;
  const c = new Connection('wss://mac/ws', async () => true, () => { mac = new FakeMac(snap, hello); return mac; }, APP);
  c.start();
  mac.open();
  for (let i = 0; i < 20 && c.state !== 'online'; i += 1) await tick();
  return { c, mac };
}

/** Params the phone would send: a sample of the CURRENT params schema, so the call is well formed. */
const paramsFor = (method: string): unknown => sample(current().methods[method]!.params);

describe('IDX-746 P2 A. the current phone against the last releases\' Macs', () => {
  it('has recorded Macs to replay (a window of releases that had a phone gateway)', () => {
    expect(withPhone().length).toBeGreaterThanOrEqual(COMPAT_CONTRACT.window - 1);
  });

  for (const snap of withPhone()) {
    describe(`Mac ${snap.version}`, () => {
      it('connects, learns its version and features from host.version, and says it is compatible', async () => {
        const { c, mac } = await connect(snap);
        expect(c.state).toBe('online');
        const hello = snap.phoneMethods.includes('host.hello');
        expect(c.compat).toMatchObject({ source: hello ? 'hello' : 'version', hostVersion: snap.version, verdict: 'ok' });
        expect(mac.calls.slice(0, hello ? 1 : 2)).toEqual(hello ? ['host.hello'] : ['host.hello', 'host.version']);
        c.stop();
      });

      it('the frozen feature table says exactly what that release allowed (a feature it lists has all its methods; one it lacks has none)', () => {
        const have = new Set(legacyFeatures(snap.version));
        for (const f of PHONE_COMPAT.features) {
          if (f.id === 'hello.v1') continue;
          for (const m of f.methods) expect(snap.phoneMethods.includes(m), `${snap.version}: ${f.id} ${have.has(f.id) ? 'needs' : 'must not have'} ${m}`).toBe(have.has(f.id));
        }
      });

      it('never calls a method that release did not advertise: a missing one is NotSupported before anything is sent', async () => {
        const { c, mac } = await connect(snap);
        const before = mac.calls.length;
        for (const m of PHONE_REMOTE.methods) {
          if (snap.phoneMethods.includes(m)) continue;
          // A method this Mac lacks must be gated by a feature (the phone checks `has()`); host.hello is the handshake's own probe.
          if (m === 'host.hello') continue;
          const r = await c.call(m as never, paramsFor(m) as never).then(() => null, (e: unknown) => e);
          expect(r, `${snap.version}: ${m} would be sent to a Mac that lacks it`).toBeInstanceOf(RpcError);
          expect((r as RpcError).code, `${snap.version}: ${m}`).toBe(PHONE_COMPAT.notSupportedCode);
        }
        expect(mac.calls.length).toBe(before);
        c.stop();
      });

      it('decodes every answer that release sent, every enum value and union branch, without dropping or failing', async () => {
        const { c, mac } = await connect(snap);
        const failures: string[] = [];
        for (const m of snap.phoneMethods) {
          if (!(m in methods) || m === 'host.version' || m === 'host.hello' || !PHONE_REMOTE.methods.includes(m as never)) continue;
          const n = samples(snap.methods[m]!.result).length;
          for (let k = 0; k < n; k += 1) {
            await c.call(m as never, paramsFor(m) as never).catch((e: unknown) => failures.push(`${snap.version} ${m}: ${(e as Error).message}`));
          }
        }
        expect(failures).toEqual([]);
        expect(c.skipped.items).toBe(0);
        expect(mac.calls.length).toBeGreaterThan(5);
        c.stop();
      }, 30_000); // every answer of a release, about 2 s alone; well over the 5 s default when the whole suite runs

      it('receives every event that release sent', async () => {
        const { c, mac } = await connect(snap);
        const got: string[] = [];
        for (const e of snap.phoneEvents) {
          if (!(e in events)) continue;
          c.on(e as never, () => got.push(e));
          for (const payload of samples(snap.events[e]!)) mac.notify(e, payload);
        }
        const expected = snap.phoneEvents.filter((e) => e in events);
        expect([...new Set(got)].sort()).toEqual([...expected].sort());
        expect(c.skipped.events.size).toBe(0);
        c.stop();
      });
    });
  }

  it('a Mac that has the handshake (this build) is read through host.hello', async () => {
    const { c, mac } = await connect({ ...current(), version: '0.1.60' }, true);
    expect(mac.calls).toEqual(['host.hello']);
    expect(c.compat).toMatchObject({ source: 'hello', verdict: 'ok' });
    c.stop();
  });
});

/** The `alive` heartbeat (nothing to draw) is new: a phone without it skips that one event, so it is not a decoding problem. */
const skippedHeartbeat = (snap: ProtocolSnapshot, v: unknown): boolean =>
  (v as { event?: { type?: string } }).event?.type === 'alive' && !JSON.stringify(snap.events['session.event']).includes('"alive"');

/** What an old (strict) phone of `snap` would choke on in what `cur` sends: results and events, every enum value and union branch. */
function decoderProblems(snap: ProtocolSnapshot, cur: ProtocolSnapshot): string[] {
  const bad: string[] = [];
  const allowed = new Set(KNOWN_STRICT_PHONE_LIMITS.filter((k) => k.phone === snap.version).map((k) => k.where));
  // IDX-1166: every phone older than the release that adds the review_comments and agent_note message parts skips those parts
  // (the real decoder drops only the part, the message and its text stay: packages/protocol/test/review-ship.test.ts proves it).
  if (compareVersions(snap.version, NEW_PARTS_SINCE) < 0) allowed.add('session.messages');
  for (const m of snap.phoneMethods) {
    const now = cur.methods[m];
    if (!now || allowed.has(m)) continue;
    // IDX-1189: the host shapes Codex (0.1.82) off the wire before an older phone decodes it.
    for (const v of samples(now.result)) for (const p of validate(snap.methods[m]!.result, shapeWireForPhone(v, snap.version))) bad.push(`${m}: ${p}`);
  }
  for (const e of snap.phoneEvents) {
    const now = cur.events[e];
    if (!now || allowed.has(`event:${e}`)) continue;
    for (const v of samples(now)) {
      if (e === 'session.event' && skippedHeartbeat(snap, v)) continue;
      for (const p of validate(snap.events[e]!, shapeWireForPhone(v, snap.version))) bad.push(`event:${e}: ${p}`);
    }
  }
  // A value named in a KNOWN_STRICT_PHONE_ENUM_LIMITS row for this phone is a documented limit, not a failure; any other new value still fails.
  const accepted = KNOWN_STRICT_PHONE_ENUM_LIMITS.filter((k) => k.phone === snap.version);
  return bad.filter((p) => !accepted.some((k) => p.includes(`"${k.value}" is not one of`)));
}

describe('IDX-746 P2 B. the last releases\' phones against the current host', () => {
  const cur = current();

  for (const snap of withPhone()) {
    describe(`phone built for ${snap.version}`, () => {
      it('every method it calls is still answered (or a DEPRECATIONS row keeps it until its release)', () => {
        const gone = snap.phoneMethods.filter((m) => !(PHONE_REMOTE.methods as readonly string[]).includes(m));
        expect(gone).toEqual([]);
        for (const m of snap.phoneMethods) expect(m in methods, `${m} is a host method`).toBe(true);
      });

      it('the host accepts the requests that phone sends (no InvalidParams), for every enum value it can send', () => {
        const bad: string[] = [];
        for (const m of snap.phoneMethods) {
          const spec = (methods as Record<string, { params: { safeParse(v: unknown): { success: boolean; error?: { message: string } } } }>)[m];
          if (!spec) continue;
          for (const params of samples(snap.methods[m]!.params)) {
            const r = spec.params.safeParse(params);
            if (!r.success) bad.push(`${m} ${JSON.stringify(params).slice(0, 120)}: ${r.error?.message.slice(0, 160)}`);
          }
        }
        expect(bad).toEqual([]);
      });

      it('what the host sends back still satisfies that phone\'s own decoder (results, then events)', () => {
        expect(decoderProblems(snap, cur)).toEqual([]);
      });
    });
  }
});

describe('IDX-746 P2 the contract tests can fail', () => {
  const newest = (): ProtocolSnapshot => recorded().at(-1)!;
  it('B notices a value the host started sending that an older strict phone cannot read', () => {
    const cur = JSON.parse(JSON.stringify(current())) as ProtocolSnapshot;
    const item = cur.methods['session.list']!.result.items as JsonSchema;
    const status = (item.properties as Record<string, JsonSchema>).status!;
    status.enum = [...(status.enum as string[]), 'a-status-from-the-future'];
    // a copy with no known limits, so the closed list above cannot hide the method this test mutates
    expect(decoderProblems({ ...newest(), version: 'self-test' }, cur).join('\n')).toContain('session.list');
    expect(decoderProblems(newest(), current())).toEqual([]);
  });
  it('B notices a field the host stopped sending', () => {
    const cur = JSON.parse(JSON.stringify(current())) as ProtocolSnapshot;
    const item = cur.methods['session.list']!.result.items as JsonSchema;
    delete (item.properties as Record<string, unknown>).title;
    item.required = (item.required as string[]).filter((r) => r !== 'title');
    expect(decoderProblems({ ...newest(), version: 'self-test' }, cur).join('\n')).toContain('title');
  });
  it('IDX-1189: a 0.1.81 phone is sent Codex already shaped, and a 0.1.82 phone is still sent Codex', () => {
    const list = samples(current().methods['session.list']!.result);
    expect(JSON.stringify(list)).toContain('"codex"');
    expect(JSON.stringify(shapeWireForPhone(list, '0.1.81'))).not.toContain('"codex"');
    expect(JSON.stringify(shapeWireForPhone(list, '0.1.82'))).toContain('"codex"');
    expect(decoderProblems(newest(), current())).toEqual([]);
  });
  it('IDX-1340: a phone older than 0.1.89 is sent the Keychain-slot Claude account as a Claude subscription, a 0.1.89 phone gets the real kind', () => {
    const list = samples(current().methods['profile.list']!.result);
    expect(JSON.stringify(list)).toContain('"claude-keychain"');
    for (const v of ['0.1.77', '0.1.84', '0.1.88']) expect(JSON.stringify(shapeWireForPhone(list, v))).not.toContain('"claude-keychain"');
    expect(JSON.stringify(shapeWireForPhone(list, '0.1.89'))).toContain('"claude-keychain"');
    expect(decoderProblems(newest(), current())).toEqual([]);
  });
  it('A notices a Mac whose answer the current phone cannot decode (the top-level shape is wrong)', async () => {
    const snap = JSON.parse(JSON.stringify(newest())) as ProtocolSnapshot;
    snap.methods['session.list']!.result = { type: 'object', properties: {}, required: [] };
    const { c } = await connect(snap);
    await expect(c.call('session.list', {})).rejects.toBeInstanceOf(Error);
    c.stop();
  });
});

/** IDX-1166: the first release whose Mac may send `review_comments` and `agent_note` message parts (same as the `review.ship` feature). */
const NEW_PARTS_SINCE = '0.1.82';

/**
 * Releases whose phone decodes enums strictly (no open enums before the handshake release, IDX-746 R3) cannot read a value added after
 * them. Each row names the phone release, the method or `event:<name>`, and why; the list is closed: a new row needs a reason, and
 * the phone fix is "update the app", never "do not add enum values".
 */
const KNOWN_STRICT_PHONE_LIMITS: Array<{ phone: string; where: string; why: string }> = [
  '0.1.51', '0.1.52', '0.1.53', '0.1.54', '0.1.55', '0.1.56', '0.1.57', '0.1.58', '0.1.59',
].map((phone) => ({
  phone,
  where: 'event:session.event',
  why: 'Next-step chips send a next_steps session event. A phone from this release skips that one event; the rest of the chat still decodes.',
})).concat(
  ['0.1.66', '0.1.67', '0.1.68', '0.1.69', '0.1.70', '0.1.71', '0.1.72', '0.1.73', '0.1.74', '0.1.75', '0.1.76'].flatMap((phone) => ['profile.list', 'session.list', 'session.create', 'session.archive', 'session.setMode', 'session.search'].map((where) => ({
    phone,
    where,
    why: 'Kimi adds the kind and provider "kimi". The account is always listed. A phone from this release cannot decode that list: update the phone app.',
  }))),
  ['0.1.66', '0.1.67', '0.1.68', '0.1.69', '0.1.70', '0.1.71', '0.1.72', '0.1.73', '0.1.74', '0.1.75', '0.1.76'].flatMap((phone) => ['profile.list', 'session.list', 'session.create', 'session.archive', 'session.setMode', 'session.search'].map((where) => ({
    phone,
    where,
    why: 'OpenCode adds the kind and provider "opencode". The account is always listed. A phone from this release cannot decode that list: update the phone app.',
  }))),
);

/**
 * A new enum value (a new CLI's chat kind, provider and account kind) that a strict phone cannot read. Same rule as above: the phone fix is "update
 * the app". The account is always listed, so a phone that cannot read it fails to load that list until it is updated. Each row names the phone release, the value and why.
 */
const KNOWN_STRICT_PHONE_ENUM_LIMITS: Array<{ phone: string; value: string; why: string }> = [
  ...['0.1.66', '0.1.67', '0.1.68', '0.1.69', '0.1.70', '0.1.71', '0.1.72', '0.1.73', '0.1.74', '0.1.75', '0.1.76',
].flatMap((phone) => ['dsh', 'dsh-default'].map((value) => ({
  phone,
  value,
  why: 'DeepSeek Harness is always listed. A phone from this release needs the app update to read a "dsh" chat or account.',
}))),
// IDX-1167: Codex is always listed too (its built-in account), so a strict phone from before it needs the app update to read a "codex" chat or account.
...['0.1.66', '0.1.67', '0.1.68', '0.1.69', '0.1.70', '0.1.71', '0.1.72', '0.1.73', '0.1.74', '0.1.75', '0.1.76', '0.1.77', '0.1.78', '0.1.79', '0.1.80',
].flatMap((phone) => ['codex', 'codex-default'].map((value) => ({
  phone,
  value,
  why: 'Codex is always listed. A phone from this release needs the app update to read a "codex" chat or account.',
}))),
// A search hit can name Antigravity. Phones recorded before that label cannot read the value.
...['0.1.77', '0.1.78', '0.1.79', '0.1.80', '0.1.81', '0.1.82', '0.1.83', '0.1.84'].map((phone) => ({
  phone,
  value: 'antigravity',
  why: 'A search hit may name Antigravity. A phone from this release needs the app update to read that one hit.',
})),
];
