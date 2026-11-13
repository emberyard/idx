import { describe, expect, it } from 'vitest';
import { LINK_HOST } from '@idx/protocol';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { methods } from '@idx/protocol/schemas';
import { guardCall, type GuardContext } from '../src/phone/guard.js';

/**
 * IDX-1185 item 2: every method the relay can carry, per device kind, against REMOTE-ACCESS-SPEC §5.6. Columns are
 * native · browser · guest (Y = the guard lets it through to the host handler, n = refused). A change to the guard or to
 * PHONE_REMOTE.methods that changes any cell fails here until this table (and the spec) agree.
 * `link.stepUp` is answered by the link itself, native only (host-link.test.ts, step-up).
 */
const TABLE: Record<string, string> = {
  'host.ping': 'YYY',
  'host.version': 'YYY',
  'host.hello': 'YYY',
  'profile.list': 'YYY',
  'project.list': 'YYY',
  'session.list': 'YYY',
  'session.messages': 'YYY',
  'attention.list': 'YYY',
  'session.create': 'YYn',
  'session.send': 'YYn',
  'session.interrupt': 'YYn',
  'session.answerPermission': 'Ynn',
  'session.archive': 'YYn',
  'attention.dismiss': 'YYn',
  'project.create': 'YYn',
  'project.createSandbox': 'YYn',
  'phone.folders': 'YYY',
  'session.setMode': 'YYn',
  'safety.get': 'YYY',
  'phone.alerts.get': 'YYY',
  'phone.alerts.set': 'YYn',
  'phone.alerts.subscribe': 'YYn',
  'phone.alerts.unsubscribe': 'YYn',
  'phone.alerts.test': 'YYn',
  'phone.alerts.fcm.get': 'YYn',
  'phone.alerts.fcm.subscribe': 'YYn',
  'phone.alerts.fcm.unsubscribe': 'YYn',
  'phone.apns.register': 'YYn',
  'snooze.list': 'YYY',
  'snooze.wake': 'YYn',
  'snooze.set': 'YYn',
  'session.result': 'YYY',
  'session.results': 'YYY',
  'session.diff': 'YYY',
  'account.usage': 'YYY',
  'account.models': 'YYn',
  'phone.usage': 'YYY',
  'labs.get': 'YYY',
  'project.cards': 'YYY',
  'session.search': 'YYY',
  'search.status': 'YYY',
  'pr.status': 'YYY',
  'pr.checks': 'YYY',
  'review.get': 'YYY',
  'pr.failureReport': 'YYY',
  'pr.sendFailure': 'YYn',
};

/** Answers and mode changes, where the cell depends on the params. No step-up signature is valid here. */
const VARIANTS: Array<[string, string, Record<string, unknown>, string]> = [
  ['deny', 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'deny' }, 'YYn'],
  ['allow low (browser has no fresh passkey)', 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, 'Ynn'],
  ['allow medium (browser has no recorded passkey)', 'session.answerPermission', { id: 's', permissionId: 'medium', decision: 'allow' }, 'Ynn'],
  ['allow high, no Face ID', 'session.answerPermission', { id: 's', permissionId: 'high', decision: 'allow' }, 'nnn'],
  ['allow held, no Face ID', 'session.answerPermission', { id: 's', permissionId: 'held', decision: 'allow' }, 'nnn'],
  ['allow, request not waiting', 'session.answerPermission', { id: 's', permissionId: 'gone', decision: 'allow' }, 'nnn'],
  ['always, no Face ID', 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'always' }, 'nnn'],
  ['allow + switch to Bypass, no Face ID', 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow', mode: 'bypass' }, 'nnn'],
  ['switch to Bypass, no Face ID', 'session.setMode', { id: 's', mode: 'bypass' }, 'nnn'],
  ["switch to Don't ask", 'session.setMode', { id: 's', mode: 'dontAsk' }, 'nnn'],
  ['start in Bypass', 'session.create', { kind: 'claude', projectId: 'p', permissionMode: 'bypass' }, 'nnn'],
  ['start in Auto', 'session.create', { kind: 'claude', projectId: 'p', permissionMode: 'auto' }, 'nnn'],
];

/** Mac-only: never reachable from any phone, on any channel. */
const MAC_ONLY = ['git.commit', 'git.push', 'session.revert', 'pr.create', 'pr.merge', 'review.accept', 'safety.set', 'labs.set', 'settings.set',
  'phone.revoke', 'phone.configure', 'phone.startPairing', 'link.status', 'link.pair.show', 'link.pair.confirm', 'link.signOutEverywhere', 'link.unlockAnswers', 'secrets.provide', 'phone.apns.setAuth'];

const KINDS = ['native', 'browser', 'guest'] as const;
const params: Record<string, unknown> = { 'session.create': { kind: 'claude', projectId: 'p' }, 'session.answerPermission': { id: 's', permissionId: 'low', decision: 'allow' }, 'session.setMode': { id: 's', mode: 'plan' }, 'project.create': { path: '/x' } };
const risks: Record<string, 'low' | 'medium' | 'high' | 'held'> = { low: 'low', medium: 'medium', high: 'high', held: 'held' };
const stepUp: NonNullable<GuardContext['stepUp']> = { now: () => 0, risk: (_s, p) => risks[p] ?? null, actionText: (_s, p) => (risks[p] ? 'cmd' : null), verify: () => 'bad' };

async function cells(method: string, p: unknown): Promise<string> {
  let row = '';
  for (const kind of KINDS) {
    const g = await guardCall(method, p, { folders: async () => ['/x'], stepUp, caller: { deviceId: 'd', origin: undefined, channel: 'relay', kind, ...(kind === 'guest' ? { expiresAt: 1 } : {}) } });
    row += g.ok ? 'Y' : 'n';
  }
  return row;
}

describe('relay permissions matrix (§5.6) as implemented', () => {
  it('every phone method, per kind, matches the table, and the table names every phone method', async () => {
    expect(Object.keys(TABLE).sort()).toEqual([...PHONE_REMOTE.methods].sort());
    for (const m of PHONE_REMOTE.methods) expect(await cells(m, params[m] ?? {}), m).toBe(TABLE[m]);
  });
  it('answers and mode changes', async () => {
    for (const [label, m, p, want] of VARIANTS) expect(await cells(m, p), label).toBe(want);
  });
  it('Mac-only methods are refused for every kind', async () => {
    for (const m of MAC_ONLY) expect(await cells(m, {}), m).toBe('nnn');
  });
  it('second review: EVERY method the host can serve (the real registry, not a hand list) that is not a phone method is refused on every path', async () => {
    // `methods` is the schema registry every host handler is registered against; a new Mac-only method lands here
    // automatically. Relay callers of each kind, and Wi-Fi/Tailscale callers (no channel), are all refused.
    const phone = new Set<string>(PHONE_REMOTE.methods);
    const macOnly = Object.keys(methods).filter((m) => !phone.has(m));
    expect(macOnly.length).toBeGreaterThan(100);
    // (MAC_ONLY above is kept as a readable sample; several of its names, such as git.push, are not real method names.)
    for (const m of [...macOnly, 'link.stepUp']) {
      expect(await cells(m, {}), m).toBe('nnn');
      const local = await guardCall(m, {}, { folders: async () => ['/x'], caller: { deviceId: 'd', origin: undefined } });
      expect(local.ok, `${m} (Wi-Fi/Tailscale)`).toBe(false);
    }
    // And every phone method is a real host method (no phantom entry in the allow-list).
    for (const m of PHONE_REMOTE.methods) expect(Object.keys(methods), m).toContain(m);
  });

  it('an expired guest is refused everything, on the host clock', async () => {
    const g = await guardCall('session.list', {}, { folders: async () => [], stepUp: { ...stepUp, now: () => 10 }, caller: { deviceId: 'g', origin: undefined, channel: 'relay', kind: 'guest', expiresAt: 10 } });
    expect(g.ok).toBe(false);
  });

  it('a browser Allow of low or medium risk says the Mac has not recorded a passkey', async () => {
    const caller = { deviceId: 'd', origin: undefined, channel: 'relay' as const, kind: 'browser' as const, assurance: 'none' as const };
    for (const permissionId of ['low', 'medium']) {
      const g = await guardCall('session.answerPermission', { id: 's', permissionId, decision: 'allow' }, { folders: async () => ['/x'], stepUp, caller });
      expect(g, permissionId).toEqual({ ok: false, message: LINK_HOST.copy.browserPasskeyUnrecorded });
    }
  });

  it('a stale browser passkey still asks to confirm again, and a fresh one allows a low Allow', async () => {
    const clock = { ...stepUp, now: () => LINK_HOST.passkeyFreshMs + 1 };
    const caller = { deviceId: 'd', origin: undefined, channel: 'relay' as const, kind: 'browser' as const, assurance: 'passkey' as const, passkeyAt: 0 };
    const stale = await guardCall('session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, { folders: async () => ['/x'], stepUp: clock, caller });
    expect(stale).toEqual({ ok: false, message: LINK_HOST.copy.passkeyStale });
    const fresh = await guardCall('session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow' }, { folders: async () => ['/x'], stepUp: clock, caller: { ...caller, passkeyAt: clock.now() } });
    expect(fresh.ok).toBe(true);
  });
});
