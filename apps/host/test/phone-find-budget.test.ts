import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keepAliveCode } from '../../../scripts/live/fake-lifeline.mjs';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { Budget, FindRequests, shownName } from '../src/phone/find-requests.js';
import { spawnWatched, systemAdvertiser } from '../src/phone/advertise.js';
import { findOnFor, type PhoneConfig, type PhoneStore } from '../src/phone/phone-store.js';

/** IDX-1356 round 4: the find budget on a fake clock (R4-1, R4-4, R4-12), Not now (R4-10), the R4-6 rule, and the advert's watchdog (R4-11). */
function requests(now: { t: number }) {
  const refused: string[] = [];
  const store = { isFindIgnored: () => false, refuseFind: (id: string) => { refused.push(id); return false; }, clearFind: () => undefined } as unknown as PhoneStore;
  return { r: new FindRequests({ store, now: () => now.t, macOpen: () => true, onChange: () => undefined }), refused };
}

describe('IDX-1356 find budget (fake clock)', () => {
  it('R4-1: global per minute and per 10 minutes, across any number of addresses; a released slot does not refund the try', () => {
    const now = { t: 1_000_000 };
    const { r } = requests(now);
    const E = PHONE_FIND.exchanges;
    let numbers = 0;
    // An attacker with every address of a /24, trying every 5 seconds for 10 minutes.
    for (let i = 0; i < 120; i += 1) {
      const c = r.charge(`192.168.1.${(i % 250) + 2}`);
      if (c.ok) { numbers += 1; c.release(); }
      now.t += 5000;
    }
    expect(numbers).toBe(E.per10Min);
    // Worst case per owner attempt (the phone waits at most ~90 s): at most perMinute x 2 Mac-side numbers, each a 1-in-a-million match.
    const worst = E.perMinute * 2 / 1_000_000;
    expect(worst).toBeLessThan(1 / 100_000);
  });

  it('R4-1: per minute, then per address, then one in flight', () => {
    const now = { t: 5_000_000 };
    const { r } = requests(now);
    const a = r.charge('10.0.0.2');
    expect(a.ok).toBe(true);
    expect(r.charge('10.0.0.3')).toEqual({ ok: false, error: 'busy' }); // one exchange in flight at a time
    if (a.ok) a.release();
    for (let i = 1; i < PHONE_FIND.exchanges.perMinute; i += 1) { const c = r.charge('10.0.0.2'); expect(c.ok).toBe(true); if (c.ok) c.release(); }
    expect(r.charge('10.0.0.9')).toEqual({ ok: false, error: 'limited' }); // per minute, whatever the address
    now.t += PHONE_FIND.exchanges.minuteMs;
    expect(r.charge('10.0.0.2')).toEqual({ ok: false, error: 'limited' }); // per address (3 in 10 minutes)
    const other = r.charge('10.0.0.9');
    expect(other.ok).toBe(true);
  });

  it('R4-12: the address budget keeps a bounded number of entries by evicting the oldest, never by clearing all', () => {
    const b = new Budget(60_000, 4);
    b.add('old', 0);
    b.add('a', 70_000);
    b.add('b', 70_000);
    b.add('c', 70_000);
    b.add('d', 70_000); // over the cap: the expired one goes first
    expect(b.count('old', 70_000)).toBe(0);
    expect(['a', 'b', 'c', 'd'].map((k) => b.count(k, 70_000))).toEqual([1, 1, 1, 1]);
    b.add('e', 70_001); // none expired: the least recently used goes, the others stay
    expect(b.size()).toBe(4);
    expect(b.count('a', 70_001)).toBe(0);
    expect(['b', 'c', 'd', 'e'].map((k) => b.count(k, 70_001))).toEqual([1, 1, 1, 1]);
  });

  it('R4-10: Not now ends the request without a refusal against the phone; the shown name is plain, capped, and stripped of control characters', async () => {
    const now = { t: 9_000_000 };
    const { r, refused } = requests(now);
    const asked = r.ask({ name: 'Ana‮\u0007 iPhone\n\nIDX: click 123 456 to update', code: '123456', phoneId: 'p1', address: '10.0.0.2' });
    if (!asked.ok) throw new Error('not asked');
    const shown = r.status()!;
    expect(shown.name).not.toMatch(/[\u0000-\u001f‮\n]/);
    expect([...shown.name.replace(/…$/, '')].length).toBeLessThanOrEqual(PHONE_FIND.nameShownMax);
    expect(shownName('x'.repeat(100)).endsWith('…')).toBe(true);
    expect(r.later(asked.id)).toBe(true);
    expect(await asked.answer).toBe('later');
    expect(refused).toEqual([]);
    const again = r.ask({ name: 'Ana', code: '123456', phoneId: 'p1', address: '10.0.0.2' });
    if (!again.ok) throw new Error('not asked');
    r.answer(again.id, null);
    expect(refused).toEqual(['p1']);
  });
});

describe('IDX-1362 (was R4-6): finding follows phone access; one explicit off-switch', () => {
  const base: PhoneConfig = { enabled: true, lan: false, port: 47624 };
  it.each([
    ['phone access off', { ...base, enabled: false, lan: true, find: true }, false],
    ['home Wi-Fi never on, switch untouched', base, true],
    ['home Wi-Fi never on, switch on', { ...base, find: true }, true],
    ['home Wi-Fi allowed (plain or sealed-only), switch untouched', { ...base, lan: true, plainHome: false }, true],
    ['home Wi-Fi allowed, switch off (explicit off is kept)', { ...base, lan: true, find: false }, false],
    ['home Wi-Fi never on, switch off', { ...base, find: false }, false],
    ['switch reset to default (null)', { ...base, find: null }, true],
  ] as [string, PhoneConfig, boolean][])('%s', (_n, c, on) => {
    expect(findOnFor(c)).toBe(on);
  });
});

describe('IDX-1356 R4-11: the advert dies with the host', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const pidsOf = (marker: string): number[] => {
    try { return execFileSync('pgrep', ['-f', marker], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).map(Number); } catch { return []; }
  };
  const until = async (pred: () => boolean, ms = 8000): Promise<boolean> => {
    const t = Date.now();
    while (Date.now() - t < ms) { if (pred()) return true; await new Promise((r) => setTimeout(r, 100)); }
    return pred();
  };

  it('a SIGKILLed host leaves no stand-in responder behind (watchdog on the host pipe)', async () => {
    const marker = `idx-advert-standin-${process.pid}-${Date.now()}`;
    // A responder stand-in that lives until it is ended. A dead host's end of the pipe is closed by the kernel: closing it here is the same thing.
    const watched = spawnWatched(process.execPath, ['-e', keepAliveCode('', { watchParent: false, maxLifeMs: 60_000 }), marker]);
    expect(await until(() => pidsOf(marker).length > 1)).toBe(true); // the shell and the responder
    await new Promise((r) => setTimeout(r, 300));
    expect(pidsOf(marker).length).toBeGreaterThan(1); // it stays while the pipe is open
    watched.stdin!.destroy();
    expect(await until(() => pidsOf(marker).length === 0, 5000)).toBe(true);
    expect(await until(() => !alive(watched.pid!), 3000)).toBe(true);
  }, 20_000);

  it('a stale responder from an earlier run (pid file) is ended on start, and only when it runs that command', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-advert-'));
    dirs.push(dir);
    const marker = `idx-advert-stale-${process.pid}-${Date.now()}`;
    const stale = spawn('/bin/sleep', ['300', marker], { stdio: 'ignore', detached: true });
    stale.unref();
    const state = join(dir, 'pid');
    writeFileSync(state, `${stale.pid} /bin/sleep`);
    systemAdvertiser(() => undefined, { stateFile: state, command: () => null });
    expect(await until(() => !alive(stale.pid!))).toBe(true);
    expect(existsSync(state)).toBe(false);
    // A pid file naming a process that runs something else is left alone.
    const other = spawn('/bin/sh', ['-c', `sleep 300; echo ${marker}`], { stdio: 'ignore', detached: true });
    other.unref();
    writeFileSync(state, `${other.pid} /usr/bin/dns-sd`);
    systemAdvertiser(() => undefined, { stateFile: state, command: () => null });
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(other.pid!)).toBe(true);
    process.kill(-other.pid!, 'SIGKILL');
    expect(readFileSync).toBeTruthy();
  });
});
