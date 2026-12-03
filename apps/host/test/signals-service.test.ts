import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SIGNALS } from '@idx/protocol/config-signals';
import { SIGNALS_DOC, type SignalsDoc } from '@idx/protocol/signals';
import { SignalsService, type SignalsDeps } from '../src/signals/signals-service.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function make(over: Partial<SignalsDeps> & { on?: boolean; labOn?: boolean; accept?: () => boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-signals-'));
  dirs.push(dir);
  const clock = { t: T0 };
  const sent: Array<{ doc: SignalsDoc; endpoint: string; timeoutMs: number }> = [];
  const settings = { usageSignals: over.on === false ? false : undefined };
  const lab = { on: over.labOn !== false };
  const svc = new SignalsService({
    file: join(dir, 'signals.json'), now: () => clock.t, settings: { get: () => settings }, labs: { allows: () => lab.on }, env: {}, channel: 'stable', fakeDriver: false,
    agents: () => ['claude', 'gemini'], machine: () => ({ app: '0.1.86', osVersion: '15.4.1', arch: 'arm64', locale: 'en-US' }), log: () => {}, timers: false,
    send: async (doc, endpoint, timeoutMs) => { sent.push({ doc: SIGNALS_DOC.parse(doc), endpoint, timeoutMs }); return over.accept ? over.accept() : true; },
    ...over,
  });
  return { svc, dir, file: join(dir, 'signals.json'), clock, sent, settings, lab };
}

describe('ticket 1583: SignalsService', () => {
  it('counts chats, replies, features and errors, and builds today\'s document through the schema', () => {
    const { svc } = make();
    svc.chatStarted('claude'); svc.chatStarted('claude'); svc.chatStarted('my-acp-agent');
    const agentOf = () => 'claude';
    svc.observe('session.event', { sessionId: 's1', event: { type: 'status', status: 'working' } }, agentOf);
    svc.observe('session.event', { sessionId: 's1', event: { type: 'status', status: 'idle' } }, agentOf);
    svc.observe('session.event', { sessionId: 's2', event: { type: 'status', status: 'error' } }, agentOf); // never worked: a start failure
    svc.feature('browser'); svc.usageEvent('panel.files'); svc.usageEvent('settings.data'); svc.usageEvent('settings.phone'); svc.usageEvent('shortcut.whatever');
    svc.error('host-restart');
    const { on, doc } = svc.pending();
    expect(on).toBe(true);
    expect(doc).toMatchObject({ v: 1, day: '2026-12-01', app: '0.1.86', channel: 'stable', os: '15.4', chip: 'arm64', locale: 'en', agents: ['claude', 'gemini'] });
    expect(doc?.chats).toEqual({ claude: 2, custom: 1 });
    expect(doc?.replies).toEqual({ claude: 1 });
    expect(doc?.features).toEqual({ browser: 1, files: 1, settings: 1, phone: 1 });
    expect(doc?.errors).toEqual({ 'host-restart': 1, 'start-failure': 1 });
    expect(doc && 'minutes' in doc).toBe(false);
  });

  it('minutes come from presence samples: only focused, unlocked, active time counts; none measured = field left out', () => {
    const { svc, clock } = make();
    svc.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    clock.t += 15_000; svc.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    clock.t += 15_000; svc.presence({ idleMs: 0, locked: true, asleep: false, appFocused: true });
    clock.t += 15_000; svc.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    expect(svc.pending().doc?.minutes).toBe(0); // 30 s counted, less than a whole minute
    for (let i = 0; i < 8; i++) { clock.t += 15_000; svc.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true }); }
    expect(svc.pending().doc?.minutes).toBe(2);
    const b = make();
    b.svc.presence({ idleMs: 0, locked: false, asleep: false }); // appFocused not reported: not measured
    expect(b.svc.pending().doc && 'minutes' in b.svc.pending().doc!).toBe(false);
  });

  it('day roll-over: a finished day is sent once, to the endpoint, with a short timeout; today is not sent', async () => {
    const { svc, clock, sent } = make();
    svc.chatStarted('claude'); svc.feature('files');
    await svc.tick();
    expect(sent).toHaveLength(0); // today is still open
    clock.t += DAY;
    svc.chatStarted('gemini');
    await svc.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ endpoint: SIGNALS.endpoint, timeoutMs: SIGNALS.timeoutMs });
    expect(sent[0]!.doc.day).toBe('2026-12-01');
    expect(sent[0]!.doc.chats).toEqual({ claude: 1 });
    await svc.tick();
    expect(sent).toHaveLength(1); // sent days are gone, and one attempt a day
    expect(svc.pending().doc?.day).toBe('2026-12-02');
    expect(svc.pending().doc?.chats).toEqual({ gemini: 1 });
  });

  it('a failed send keeps the day, tries once a day, and sends the oldest day first when it works', async () => {
    let ok = false;
    const { svc, clock, sent } = make({ accept: () => ok });
    svc.chatStarted('claude');
    clock.t += DAY; svc.chatStarted('claude'); svc.chatStarted('claude');
    await svc.tick();
    expect(sent.map((s) => s.doc.day)).toEqual(['2026-12-01']);
    await svc.tick();
    expect(sent).toHaveLength(1); // not again the same day
    clock.t += DAY; ok = true;
    await svc.tick();
    expect(sent.map((s) => s.doc.day)).toEqual(['2026-12-01', '2026-12-01', '2026-12-02']);
    ok = true; clock.t += DAY;
    await svc.tick();
    expect(sent.at(-1)!.doc.day).toBe('2026-12-03');
  });

  it('a sender that throws is a failed send, never an error out of tick()', async () => {
    const { svc, clock } = make({ send: async () => { throw new Error('offline'); } });
    svc.feature('files');
    clock.t += DAY;
    await expect(svc.tick()).resolves.toBeUndefined();
    expect(svc.pending().on).toBe(true);
  });

  it('a day unsent for more than 7 days is dropped', async () => {
    const { svc, clock, sent, file } = make({ accept: () => false });
    svc.chatStarted('claude'); // 1 Dec
    svc.flush(true);
    for (let i = 0; i < 9; i++) { clock.t += DAY; await svc.tick(); }
    const held = Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { days: Record<string, unknown> }).days);
    expect(held).not.toContain('2026-12-01');
    expect(held.length).toBeLessThanOrEqual(SIGNALS.keepDays + 1);
    expect(sent.length).toBeGreaterThan(0);
  });

  it('writes signals.json with a random install id and the counts; no names in the file', () => {
    const { svc, file } = make();
    svc.chatStarted('claude'); svc.flush(true);
    const raw = readFileSync(file, 'utf8');
    expect(JSON.parse(raw).install).toMatch(/^[0-9a-f-]{36}$/);
    expect(raw).not.toMatch(/Users|@/);
  });

  describe('every off switch is checked at count time and at send time', () => {
    const offCases: Array<[string, Partial<Parameters<typeof make>[0]>]> = [
      ['the host setting usageSignals = false', { on: false }],
      ['DO_NOT_TRACK=1', { env: { DO_NOT_TRACK: '1' } }],
      ['IDX_SIGNALS=0', { env: { IDX_SIGNALS: '0' } }],
      ['the Labs switch off', { labOn: false }],
      ['the fake driver (and non-macOS)', { fakeDriver: true }],
      ['an unpackaged development run', { channel: 'dev' }],
    ];
    for (const [name, over] of offCases) {
      it(`${name}: nothing is counted, written or sent`, async () => {
        const { svc, clock, sent, file } = make(over);
        svc.chatStarted('claude'); svc.feature('files'); svc.error('host-restart'); svc.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
        svc.observe('session.event', { sessionId: 's', event: { type: 'status', status: 'error' } }, () => 'claude');
        expect(svc.enabled()).toBe(false);
        expect(svc.pending()).toEqual({ on: false, doc: null });
        clock.t += DAY;
        await svc.tick();
        svc.flush(true);
        expect(sent).toHaveLength(0);
        expect(existsSync(file)).toBe(false);
      });
    }
    it('an unpackaged run is on only with IDX_SIGNALS=1', () => {
      expect(make({ channel: 'dev', env: { IDX_SIGNALS: '1' } }).svc.enabled()).toBe(true);
      expect(make({ channel: 'dev', env: { DO_NOT_TRACK: '1', IDX_SIGNALS: '1' } }).svc.enabled()).toBe(false);
    });
    it('turning it off deletes what was held, including the install id, and nothing more is sent', async () => {
      const { svc, clock, sent, file, settings } = make();
      svc.chatStarted('claude'); svc.flush(true);
      expect(existsSync(file)).toBe(true);
      const first = JSON.parse(readFileSync(file, 'utf8')).install as string;
      settings.usageSignals = false as never;
      svc.settingsChanged();
      expect(existsSync(file)).toBe(false);
      clock.t += DAY; await svc.tick();
      expect(sent).toHaveLength(0);
      settings.usageSignals = undefined as never;
      svc.chatStarted('claude'); svc.flush(true);
      expect(JSON.parse(readFileSync(file, 'utf8')).install).not.toBe(first);
    });
    it('switching off while a request is in flight deletes the file when it returns', async () => {
      let release: (v: boolean) => void = () => {};
      const { svc, clock, file, settings } = make({ send: () => new Promise<boolean>((r) => { release = r; }) });
      svc.chatStarted('claude'); svc.flush(true);
      clock.t += DAY;
      const p = svc.tick();
      settings.usageSignals = false as never;
      release(true);
      await p;
      expect(existsSync(file)).toBe(false);
    });
  });

  it('does not block: counting is synchronous and the file is not written on every count', () => {
    const { svc, file, clock } = make();
    svc.chatStarted('claude');
    expect(existsSync(file)).toBe(true); // first count flushes (lastSave was 0)
    const before = readFileSync(file, 'utf8');
    clock.t += 1000; svc.chatStarted('claude');
    expect(readFileSync(file, 'utf8')).toBe(before); // within 30 s: memory only
    clock.t += 31_000; svc.chatStarted('claude');
    expect(readFileSync(file, 'utf8')).not.toBe(before);
  });
});
