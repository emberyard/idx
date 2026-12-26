import { MODEL_PICKS } from '@idx/protocol/model-picks';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { ENV_PHONE_LOOPBACK_PAIRING, PHONE_REMOTE, SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { validate } from '@idx/protocol/compat-snapshot';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { PhoneTailscale } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { listPhoneFolders } from '../src/phone/folders.js';
import { cookieFresh, isAwayRequest, isFunnelRequest, readCookie, serveLoginOk, startGateway, viaOf } from '../src/phone/gateway.js';
import { pairingBase } from '../src/phone/phone-service.js';
import { GUARD_COPY, guardCall } from '../src/phone/guard.js';
import { PairingCodes, TokenBucket, normalizeCode } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { probeTailscale } from '../src/phone/tailscale.js';
import { startHost, type RunningHost } from '../src/index.js';
import { HOST_VERSION } from '../src/version.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

const noFolders = { folders: async () => [] as string[] };

describe('phone pairing codes', () => {
  it('work once, only the newest, and expire', () => {
    let t = 1000;
    const p = new PairingCodes(() => t);
    const first = p.issue();
    const second = p.issue();
    expect(first.code).toHaveLength(PHONE_REMOTE.pairing.codeLength);
    expect(p.consume(first.code, 'a')).toBe('wrong');
    expect(p.consume(second.code.toLowerCase().replace(/(.{4})/, '$1-'), 'a')).toBe('ok');
    expect(p.consume(second.code, 'a')).toBe('wrong');
    const third = p.issue();
    t += PHONE_REMOTE.pairing.ttlMs + 1;
    expect(p.consume(third.code, 'a')).toBe('expired');
  });

  it('refuse every attempt after too many wrong codes, per address and in total', () => {
    let t = 0;
    const p = new PairingCodes(() => t);
    const { code } = p.issue();
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresPerAddress; i += 1) expect(p.consume('ZZZZZZZZ', 'bad')).toBe('wrong');
    expect(p.consume(code, 'bad')).toBe('limited');
    expect(p.consume(code, 'good')).toBe('ok');
    const again = p.issue();
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresTotal; i += 1) p.consume('ZZZZZZZZ', `addr-${i}`);
    expect(p.consume(again.code, 'fresh')).toBe('limited');
    t += PHONE_REMOTE.pairing.failureWindowMs + 1;
    expect(p.consume(p.issue().code, 'fresh')).toBe('ok');
  });

  it('normalise typed codes', () => {
    expect(normalizeCode(' ab cd-23 45 ')).toBe('ABCD2345');
  });

  it('token bucket spends a burst then refills', () => {
    let t = 0;
    const b = new TokenBucket(2, 3, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    t += 500;
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });
});

describe('phone pairing lockout (review 3)', () => {
  it('a new code clears the lockout', () => {
    const p = new PairingCodes(() => 0);
    p.issue();
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresTotal; i += 1) p.consume('ZZZZZZZZ', `a${i}`);
    expect(p.locked()).toBe(true);
    const fresh = p.issue();
    expect(p.locked()).toBe(false);
    expect(p.consume(fresh.code, 'a0')).toBe('ok');
  });
});

describe('phone guard', () => {
  it('IDX-1592: the chat menu calls (Rename, Pin, Bring back) pass with only their named, typed fields; nothing else rides along', async () => {
    expect(await guardCall('session.rename', { id: 's1', title: '  New name ', path: '/etc', mode: 'bypass' }, noFolders)).toEqual({ ok: true, params: { id: 's1', title: 'New name' } });
    expect(await guardCall('session.rename', { id: 's1', title: '   ' }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.title });
    expect(await guardCall('session.rename', { id: 's1', title: 'x'.repeat(PHONE_REMOTE.titleMaxChars + 1) }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.title });
    expect(await guardCall('session.rename', { id: 5, title: 'a' }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.title });
    expect(await guardCall('session.setPinned', { id: 's1', pinned: true, extra: 1 }, noFolders)).toEqual({ ok: true, params: { id: 's1', pinned: true } });
    expect(await guardCall('session.setPinned', { id: 's1', pinned: 'yes' }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    expect(await guardCall('session.unarchive', { id: 's1', anything: 'else' }, noFolders)).toEqual({ ok: true, params: { id: 's1' } });
    expect(await guardCall('session.unarchive', {}, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    // What a phone still may never do to a chat: delete it, fork it, rewind or revert its files, or change its settings.
    // IDX-1689: session.setModel is on the list now, but without the Mac's chat facts the guard cannot judge it and refuses (phone-model.test.ts).
    expect(await guardCall('session.setModel', { id: 's1', model: 'opus' }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    for (const m of ['session.delete', 'session.fork', 'session.revert', 'session.rewind', 'session.runShell', 'session.setAccount']) {
      expect(await guardCall(m, { id: 's1' }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    }
  });

  it('IDX-2057: favourite models and marks: only the three calls, only their named fields, only agents a phone can start', async () => {
    expect(await guardCall('modelPicks.get', { anything: 1 }, noFolders)).toEqual({ ok: true, params: {} });
    expect(await guardCall('modelPicks.setStar', { agent: 'claude', model: 'opus', on: true, path: '/etc', marks: {} }, noFolders)).toEqual({ ok: true, params: { agent: 'claude', model: 'opus', on: true } });
    expect(await guardCall('modelPicks.setMark', { agent: 'opencode', model: 'venice/x', mark: null, starred: {} }, noFolders)).toEqual({ ok: true, params: { agent: 'opencode', model: 'venice/x', mark: null } });
    const no = { ok: false, message: GUARD_COPY.picks };
    for (const bad of [{ agent: 'antigravity', model: 'x', on: true }, { agent: 'acp', model: 'x', on: true }, { agent: 'claude', model: '', on: true }, { agent: 'claude', model: 'x'.repeat(MODEL_PICKS.modelMaxChars + 1), on: true },
      { agent: 'claude', model: 'a\nb', on: true }, { agent: 'claude', model: 'opus', on: 'yes' }, { agent: 'claude', model: ['opus'], on: true }]) {
      expect(await guardCall('modelPicks.setStar', bad, noFolders)).toEqual(no);
    }
    expect(await guardCall('modelPicks.setMark', { agent: 'claude', model: 'opus' }, noFolders)).toEqual(no);
    for (const m of ['modelPicks.import', 'settings.get', 'settings.set']) expect(await guardCall(m, {}, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
  });

  it('refuses every method outside the allow-list', async () => {
    // IDX-746: a phone may read the Labs switches (to see whether phone.v2 is on) and never move one.
    expect(await guardCall('labs.get', {}, noFolders)).toMatchObject({ ok: true });
    // IDX-746 P5: read-only search and project cards; a phone cannot ask the Mac to re-read every folder.
    expect(await guardCall('session.search', { query: 'pair' }, noFolders)).toMatchObject({ ok: true });
    // ticket 1941: the All chats params never come in from a phone.
    expect(await guardCall('session.search', { query: 'pair', perChat: true, projectIds: ['x'] }, noFolders)).toEqual({ ok: true, params: { query: 'pair' } });
    expect(await guardCall('search.status', {}, noFolders)).toMatchObject({ ok: true });
    expect(await guardCall('project.cards', { refresh: true, ids: ['p'] }, noFolders)).toEqual({ ok: true, params: { ids: ['p'] } });
    for (const m of ['search.rebuild', 'search.setEnabled']) expect(await guardCall(m, {}, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    for (const m of ['settings.set', 'phone.revoke', 'phone.configure', 'phone.startPairing', 'terminal.open', 'session.runShell', 'files.read', 'account.delete', 'secrets.provide', 'safety.set', 'labs.set', 'labs.rollback']) {
      expect(await guardCall(m, {}, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    }
  });

  it('keeps new chats to safe modes, real chat kinds and no first use of a billed account', async () => {
    expect(await guardCall('session.create', { projectId: 'p', kind: 'shell' }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.kind });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'dont-ask' }, noFolders)).toMatchObject({ ok: false });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', deferStart: true }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.deferStart });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', meteredConsent: true }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.metered });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'gemini', chatOptions: { fastMode: true } }, noFolders))
      .toEqual({ ok: true, params: { projectId: 'p', kind: 'gemini', permissionMode: PHONE_REMOTE.defaultMode } });
    expect(await guardCall('session.answerPermission', { id: 's', permissionId: 'x', decision: 'allow', mode: 'auto' }, noFolders)).toMatchObject({ ok: false });
    expect(await guardCall('session.answerPermission', { id: 's', permissionId: 'x', decision: 'allow', mode: 'plan' }, noFolders)).toMatchObject({ ok: true });
  });

  it('IDX-1113: Run without asking from a phone needs its own confirmation every time; a stricter mode never does; Auto and Don\'t ask stay on the Mac', async () => {
    const confirmed = new Set<string>();
    const facts = { trustByProject: {} as Record<string, string>, bypassConfirmed: {} as Record<string, boolean>, alwaysBypass: false, defaultMode: null as string | null };
    const ctx = {
      folders: async () => [] as string[],
      bypass: { facts: () => ({ ...facts, bypassConfirmed: Object.fromEntries([...confirmed].map((id) => [id, true])) }), confirm: (id: string) => { confirmed.add(id); }, projectOf: (sid: string) => (sid === 's1' ? 'p' : null) },
    };
    const needs = { ok: false, message: GUARD_COPY.bypassConfirm };
    expect(GUARD_COPY.bypassConfirm).toBe('Run without asking needs your confirmation on this phone.');
    // Refused without the flag (or with anything but `true`), and nothing is recorded.
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass' }, ctx)).toEqual(needs);
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass', confirmBypass: 'yes' }, ctx)).toEqual(needs);
    expect(await guardCall('session.setMode', { id: 's1', mode: 'bypass' }, ctx)).toEqual(needs);
    expect(await guardCall('session.setMode', { id: 'unknown', mode: 'bypass', confirmBypass: true }, ctx)).toEqual(needs);
    expect(await guardCall('session.answerPermission', { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass' }, ctx)).toEqual(needs);
    expect(await guardCall('session.quickStart', { permissionMode: 'bypass' }, ctx)).toEqual(needs);
    expect(confirmed.size).toBe(0);
    // Accepted with it: the flag and a spoofed name are stripped, the project's confirmation is recorded.
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass', confirmBypass: true, phoneName: 'Hacker' }, ctx))
      .toEqual({ ok: true, params: { projectId: 'p', kind: 'claude', permissionMode: 'bypass' } });
    expect(confirmed.has('p')).toBe(true);
    expect(await guardCall('session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true, phoneName: 'Hacker' }, ctx)).toEqual({ ok: true, params: { id: 's1', mode: 'bypass' } });
    expect(await guardCall('session.answerPermission', { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass', confirmBypass: true, phoneName: 'Hacker' }, ctx))
      .toEqual({ ok: true, params: { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass' } });
    expect(await guardCall('session.quickStart', { permissionMode: 'bypass', confirmBypass: true, phoneName: 'Hacker' }, ctx)).toEqual({ ok: true, params: { kind: 'claude', permissionMode: 'bypass' } });
    // Even a project the Mac already confirmed (or Always use Bypass) still needs the phone's own word.
    facts.trustByProject.p = 'full';
    facts.alwaysBypass = true;
    expect(await guardCall('session.setMode', { id: 's1', mode: 'bypass' }, ctx)).toEqual(needs);
    // Switching to a stricter mode needs no confirmation. Don't ask and Auto stay refused.
    expect(await guardCall('session.setMode', { id: 's1', mode: 'plan' }, noFolders)).toEqual({ ok: true, params: { id: 's1', mode: 'plan' } });
    expect(await guardCall('session.setMode', { id: 's1', mode: 'ask' }, noFolders)).toEqual({ ok: true, params: { id: 's1', mode: 'ask' } });
    expect(await guardCall('session.answerPermission', { id: 's1', permissionId: 'x', decision: 'allow', mode: 'accept-edits', phoneName: 'Hacker', phonePath: 'lan' }, noFolders))
      .toEqual({ ok: true, params: { id: 's1', permissionId: 'x', decision: 'allow', mode: 'accept-edits' } });
    for (const mode of ['auto', 'dont-ask']) {
      expect(await guardCall('session.setMode', { id: 's1', mode, confirmBypass: true }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.mode });
      expect(await guardCall('session.quickStart', { permissionMode: mode }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.mode });
    }
    expect(await guardCall('safety.set', { bypassConfirmed: { p: true } }, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    expect(await guardCall('safety.get', {}, noFolders)).toMatchObject({ ok: true });
  });

  it('IDX-1113: with the Mac-only setting a phone cannot turn Bypass on at all', async () => {
    const was = PHONE_REMOTE.bypassFromPhone;
    (PHONE_REMOTE as { bypassFromPhone: string }).bypassFromPhone = 'mac-only';
    try {
      const mac = { ok: false, message: GUARD_COPY.bypassOnMac };
      expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass', confirmBypass: true }, noFolders)).toEqual(mac);
      expect(await guardCall('session.quickStart', { permissionMode: 'bypass', confirmBypass: true }, noFolders)).toEqual(mac);
    } finally { (PHONE_REMOTE as { bypassFromPhone: string }).bypassFromPhone = was; }
  });

  it('IDX-1335: the Mac switch (on by default) decides; a phone without a key keeps confirmBypass; a phone with a key needs a verified step-up', async () => {
    const confirmed = new Set<string>();
    const facts = { trustByProject: {} as Record<string, string>, bypassConfirmed: {} as Record<string, boolean>, alwaysBypass: false, defaultMode: null as string | null };
    let allowed = true;
    let hasKey = false;
    const verified: Array<{ action: string; target: string }> = [];
    const ctx = {
      folders: async () => [] as string[],
      caller: { deviceId: 'phone-1', origin: undefined },
      bypass: { facts: () => ({ ...facts, bypassConfirmed: Object.fromEntries([...confirmed].map((id) => [id, true])) }), confirm: (id: string) => { confirmed.add(id); }, projectOf: (sid: string) => (sid === 's1' ? 'p' : null) },
      stepUp: {
        allowed: () => allowed,
        hasKey: () => hasKey,
        verify: (_d: string, t: { action: string; target: string }, proof: unknown) => { verified.push(t); return (proof as { signature?: string }).signature === 'good'; },
      },
    };
    const flagged: Array<[string, Record<string, unknown>]> = [
      ['session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass', confirmBypass: true }],
      ['session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true }],
      ['session.answerPermission', { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass', confirmBypass: true }],
      ['session.quickStart', { permissionMode: 'bypass', confirmBypass: true }],
    ];
    // Switch on (the default), no key: the old rule. confirmBypass: true is accepted, exactly as on every released phone.
    for (const [m, p] of flagged) expect(await guardCall(m, p, ctx)).toMatchObject({ ok: true });
    expect(confirmed.has('p')).toBe(true);
    expect(verified).toHaveLength(0);
    // Switch off at the Mac: refused, nothing verified.
    allowed = false;
    for (const [m, p] of flagged) expect(await guardCall(m, p, ctx)).toEqual({ ok: false, message: GUARD_COPY.bypassOnMac });
    allowed = true;
    // A key: the bare flag proves nothing; a bad proof is refused; a good one is bound to the action and its target and stripped.
    hasKey = true;
    for (const [m, p] of flagged) expect(await guardCall(m, p, ctx)).toEqual({ ok: false, message: GUARD_COPY.bypassConfirm });
    expect(await guardCall('session.setMode', { id: 's1', mode: 'bypass', stepUp: { id: 'c', signature: 'bad' } }, ctx)).toEqual({ ok: false, message: GUARD_COPY.bypassStepUpFailed });
    verified.length = 0;
    const good = { id: 'c', signature: 'good' };
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass', stepUp: good, phoneName: 'Hacker' }, ctx))
      .toEqual({ ok: true, params: { projectId: 'p', kind: 'claude', permissionMode: 'bypass' } });
    expect(await guardCall('session.setMode', { id: 's1', mode: 'bypass', stepUp: good }, ctx)).toEqual({ ok: true, params: { id: 's1', mode: 'bypass' } });
    expect(await guardCall('session.answerPermission', { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass', stepUp: good }, ctx))
      .toEqual({ ok: true, params: { id: 's1', permissionId: 'x', decision: 'allow', mode: 'bypass' } });
    expect(await guardCall('session.quickStart', { permissionMode: 'bypass', stepUp: good }, ctx)).toEqual({ ok: true, params: { kind: 'claude', permissionMode: 'bypass' } });
    expect(verified).toEqual([{ action: 'create', target: 'p' }, { action: 'setMode', target: 's1' }, { action: 'answer', target: 'x' }, { action: 'quickStart', target: 'new' }]);
  });

  it('review 6: a new chat runs only on an account of the same CLI, never Antigravity or a billed one', async () => {
    const accounts: Record<string, { provider: string; kind?: string; metered?: boolean }> = {
      personal: { provider: 'claude' }, agy: { provider: 'gemini', kind: 'antigravity-default' }, gem: { provider: 'gemini' }, api: { provider: 'claude', metered: true },
    };
    const ctx = { ...noFolders, account: (id: string | undefined) => accounts[id ?? 'personal'] ?? null };
    expect(await guardCall('session.create', { projectId: 'p', kind: 'gemini', profileId: 'agy' }, ctx)).toMatchObject({ ok: false, message: GUARD_COPY.account });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'gemini', profileId: 'personal' }, ctx)).toMatchObject({ ok: false, message: GUARD_COPY.account });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', profileId: 'gem' }, ctx)).toMatchObject({ ok: false, message: GUARD_COPY.account });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', profileId: 'api' }, ctx)).toMatchObject({ ok: false, message: GUARD_COPY.metered });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', profileId: 'nope' }, ctx)).toMatchObject({ ok: false });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'gemini', profileId: 'gem' }, ctx)).toMatchObject({ ok: true });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude' }, ctx)).toMatchObject({ ok: true });
  });

  it('IDX-1731: a chat with no project and no account named is checked against the default account', async () => {
    const billed = { ...noFolders, account: (id: string | undefined) => (id === undefined ? { provider: 'claude', metered: true } : { provider: 'claude' }) };
    expect(await guardCall('session.quickStart', { kind: 'claude', permissionMode: 'ask' }, billed)).toMatchObject({ ok: false, message: GUARD_COPY.metered });
    const agy = { ...noFolders, account: (id: string | undefined) => (id === undefined ? { provider: 'gemini', kind: 'antigravity-default' } : null) };
    expect(await guardCall('session.quickStart', { kind: 'gemini', permissionMode: 'ask' }, agy)).toMatchObject({ ok: false, message: GUARD_COPY.account });
    const plain = { ...noFolders, account: () => ({ provider: 'claude' }) };
    expect(await guardCall('session.quickStart', { kind: 'claude', permissionMode: 'ask' }, plain)).toMatchObject({ ok: true });
  });

  it('never passes a Mac file path from a phone', async () => {
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', images: ['/etc/passwd'] } }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.images });
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', images: [] } }, noFolders)).toEqual({ ok: true, params: { id: 's', input: { text: 'hi', via: 'phone' } } }); // ticket 823: marked as typed on the phone
    // IDX-1662: a send is always marked as typed on the phone (a phone cannot claim another origin), and the guard's picture, length and path rules are the ones a terminal chat's send sees too.
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', via: 'desktop' } }, noFolders)).toEqual({ ok: true, params: { id: 's', input: { text: 'hi', via: 'phone' } } });
    expect(await guardCall('session.send', { id: 's', input: { text: 'x'.repeat(SEND_LATENCY.phoneMaxChars + 1) } }, noFolders)).toMatchObject({ ok: false });
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', images: ['/Users/me/a.png'] } }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.images });
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', attachments: ['x'] } }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.attachments }); // no picture store in this context
    expect(await guardCall('session.setMode', { id: 's', mode: 'auto' }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.mode }); // a terminal chat gains no mode a phone could not set
    const folders = { folders: async () => ['/Users/me/code/app'] };
    expect(await guardCall('project.create', { path: '/etc' }, folders)).toMatchObject({ ok: false, message: GUARD_COPY.folder });
    expect(await guardCall('project.create', { path: '/Users/me/code/app' }, folders)).toMatchObject({ ok: true });
    expect(await guardCall('project.createSandbox', { name: 'x', asProject: false, gitInit: false }, noFolders)).toEqual({ ok: true, params: { name: 'x', asProject: true, gitInit: true } });
    expect(await guardCall('session.quickStart', { kind: 'claude', permissionMode: 'ask', firstPrompt: 'hi', profileId: 'personal' }, noFolders)).toMatchObject({ ok: true, params: { kind: 'claude', permissionMode: 'ask', firstPrompt: 'hi' } });
    expect(await guardCall('session.quickStart', { kind: 'claude', permissionMode: 'bypass' }, noFolders)).toMatchObject({ ok: false });
  });
});

describe('phone folders and Tailscale', () => {
  let root: string;
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-folders-'))); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('offers the siblings of existing projects, never hidden folders or projects', () => {
    const code = join(root, 'code');
    for (const d of ['app', 'site', '.secret', 'tool']) mkdirSync(join(code, d), { recursive: true });
    mkdirSync(join(code, 'site', '.git'));
    writeFileSync(join(code, 'notes.txt'), 'x');
    const list = listPhoneFolders([join(code, 'app')], root);
    expect(list.map((f) => f.name).sort()).toEqual(['site', 'tool']);
    expect(list.find((f) => f.name === 'site')?.git).toBe(true);
    expect(listPhoneFolders([], root)).toEqual([]);
  });

  it('reads Tailscale without changing it', async () => {
    const calls: string[][] = [];
    const missing = await probeTailscale(1234, { exists: () => false, run: async () => null });
    expect(missing).toEqual({ installed: false, running: false, serveCommand: 'tailscale serve --bg --https=443 http://127.0.0.1:1234' });
    const ready = await probeTailscale(1234, {
      exists: (p) => p === PHONE_REMOTE.tailscale.cliPaths[0],
      run: async (_f, args) => {
        calls.push([...args]);
        return args[0] === 'status' ? JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'mac.tail1.ts.net.' } }) : JSON.stringify({ Web: { 'mac.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:1234' } } } } });
      },
    });
    expect(ready).toMatchObject({ installed: true, running: true, dnsName: 'mac.tail1.ts.net', serving: true });
    const withLogin = await probeTailscale(1234, {
      exists: () => true,
      run: async (_f, args) => (args[0] === 'status'
        ? JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'mac.tail1.ts.net.', UserID: 7 }, User: { '7': { LoginName: 'owner@example.com' } } })
        : ''),
    });
    expect(withLogin.selfLogin).toBe('owner@example.com');
    expect(calls).toEqual([['status', '--json'], ['serve', 'status', '--json']]);
  });

  it('IDX-1684: reads the CLI path, Tailscale\'s state word and whether HTTPS certificates exist, without running anything else', async () => {
    const calls: string[][] = [];
    const cli = PHONE_REMOTE.tailscale.cliPaths[0]!;
    const probe = (status: unknown) => probeTailscale(1234, { exists: (p) => p === cli, run: async (_f, args) => { calls.push([...args]); return args[0] === 'status' ? JSON.stringify(status) : ''; } });
    expect(await probe({ BackendState: 'NeedsLogin', CertDomains: null })).toEqual({ installed: true, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(1234), cliPath: cli, backendState: 'NeedsLogin', httpsCerts: false });
    expect(await probe({ BackendState: 'Running', CertDomains: ['mac.tail1.ts.net'], Self: { DNSName: 'mac.tail1.ts.net.' } })).toMatchObject({ backendState: 'Running', httpsCerts: true, cliPath: cli });
    expect(await probe({ BackendState: 'Running', CertDomains: [] })).toMatchObject({ httpsCerts: false });
    const unknown = await probe({ BackendState: 'Running' });
    expect(unknown.httpsCerts).toBeUndefined();
    expect(calls.every((a) => a[0] === 'status' || (a[0] === 'serve' && a[1] === 'status'))).toBe(true);
    const silent = await probeTailscale(1234, { exists: (p) => p === cli, run: async () => null });
    expect(silent.backendState).toBeUndefined();
    expect(silent.httpsCerts).toBeUndefined();
  });
});

describe('phone gateway revoke race (review 4)', () => {
  it('a device removed while its socket opened is closed at its first message', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-race-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => upstream.once('listening', r));
    const store = new PhoneStore(db);
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => `ws://127.0.0.1:${(upstream.address() as { port: number }).port}`,
      guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    try {
      const { device, token } = store.add('iPhone', Date.now())!;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}`, cookie: `${PHONE_REMOTE.cookieName}=${token}` } });
      ws.on('error', () => undefined);
      await new Promise((r) => ws.once('open', r));
      store.remove(device.id); // removed without the gateway being told (the race)
      const code = await new Promise<number>((ok) => { ws.once('close', (c) => ok(c)); ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} })); });
      expect(code).toBe(PHONE_REMOTE.wsCloseRevoked);
      // IDX-674: the same for the native app's bearer socket.
      const second = store.add('Native', Date.now())!;
      const nws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${second.token}` } });
      nws.on('error', () => undefined);
      await new Promise((r) => nws.once('open', r));
      store.remove(second.device.id);
      const ncode = await new Promise<number>((ok) => { nws.once('close', (c) => ok(c)); nws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} })); });
      expect(ncode).toBe(PHONE_REMOTE.wsCloseRevoked);
    } finally {
      await gw.close();
      upstream.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('bad percent-encoding in the phone cookie', () => {
  it('returns null for a broken escape and still reads a well-formed cookie', () => {
    const req = { headers: { cookie: `${PHONE_REMOTE.cookieName}=%zz; note=a%20b` } } as IncomingMessage;
    expect(readCookie(req, PHONE_REMOTE.cookieName)).toBeNull();
    expect(readCookie(req, 'note')).toBe('a b');
    expect(readCookie({ headers: {} } as IncomingMessage, PHONE_REMOTE.cookieName)).toBeNull();
  });

  it('still serves /pair when the cookie cannot be decoded, and a throwing upgrade closes the socket', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-bad-cookie-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1',
      guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    try {
      const page = await http(port, 'GET', '/pair', { cookie: `${PHONE_REMOTE.cookieName}=%zz` });
      expect(page.status).toBe(200);
      expect(page.body).toContain('<h1>');
      const refused = await new Promise<string>((ok, fail) => {
        const socket = connect(port, '127.0.0.1', () => {
          socket.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: ${PHONE_REMOTE.cookieName}=%zz\r\n\r\n`);
        });
        let text = '';
        socket.setEncoding('utf8');
        socket.on('data', (c: string) => { text += c; });
        socket.on('close', () => ok(text));
        socket.setTimeout(3000, () => { socket.destroy(); fail(new Error('upgrade stayed open')); });
        socket.on('error', fail);
      });
      expect(refused).toContain('401');
      const closed = await new Promise<boolean>((ok, fail) => {
        const socket = connect(port, '127.0.0.1', () => {
          socket.write(`GET http://[ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
        });
        socket.on('close', () => ok(true));
        socket.setTimeout(3000, () => { socket.destroy(); fail(new Error('upgrade stayed open')); });
        socket.on('error', () => ok(true));
      });
      expect(closed).toBe(true);
    } finally {
      await gw.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('IDX-1113: an away address the person set', () => {
  const awayHost = 'mac.example.com';
  const start = async (away: string | undefined) => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-away-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const pairing = new PairingCodes(() => 1_000_000);
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing, staticDir: null, now: () => 1_000_000, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', macLogin: () => undefined,
      awayHost: () => away, addresses: () => ['http://192.168.1.4:47624', 'https://mac.example.com'],
      guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, ...(away ? [away] : [])]),
    });
    const close = async () => { await gw.close(); db.close(); rmSync(dir, { recursive: true, force: true }); };
    return { store, pairing, port, close };
  };
  const native = { 'content-type': 'application/json', 'x-forwarded-proto': 'https' };

  it('pairs through the away name with the one-time code, records the way, and tells the phone its other addresses', async () => {
    const t = await start(awayHost);
    try {
      const wrong = await http(t.port, 'POST', '/api/pair', { ...native, host: awayHost }, JSON.stringify({ code: 'ZZZZZZZZ', client: 'native' }));
      expect(wrong.status).toBe(PHONE_REMOTE.http.forbidden);
      expect(JSON.parse(wrong.body)).toEqual({ error: 'wrong' });
      const { code } = t.pairing.issue();
      const ok = await http(t.port, 'POST', '/api/pair', { ...native, host: awayHost }, JSON.stringify({ code, client: 'native', name: 'iPhone' }));
      expect(ok.status).toBe(PHONE_REMOTE.http.ok);
      const body = JSON.parse(ok.body) as { token: string; addresses: string[] };
      expect(body.token).toMatch(/^[0-9a-f]{64}$/);
      expect(body.addresses).toEqual(['http://192.168.1.4:47624', 'https://mac.example.com']);
      expect(t.store.devices()[0]?.lastVia).toBe('away');
    } finally { await t.close(); }
  });

  it('without an away address set, the same request is still treated as Tailscale Serve and refused (nothing opens by default)', async () => {
    const t = await start(undefined);
    try {
      const { code } = t.pairing.issue();
      const r = await http(t.port, 'POST', '/api/pair', { ...native, host: awayHost }, JSON.stringify({ code, client: 'native' }));
      expect([PHONE_REMOTE.http.forbidden, PHONE_REMOTE.misdirected]).toContain(r.status);
      expect(t.store.devices()).toHaveLength(0);
    } finally { await t.close(); }
  });

  it('a Funnel request, another Host, and a socket without a token are still refused', async () => {
    const t = await start(awayHost);
    try {
      const { code } = t.pairing.issue();
      expect((await http(t.port, 'POST', '/api/pair', { ...native, host: awayHost, 'tailscale-funnel-request': '?1' }, JSON.stringify({ code, client: 'native' }))).status).toBe(PHONE_REMOTE.http.forbidden);
      expect((await http(t.port, 'POST', '/api/pair', { ...native, host: 'evil.example.com' }, JSON.stringify({ code, client: 'native' }))).status).toBe(PHONE_REMOTE.http.forbidden); // looks like Serve, and no Tailscale login
      expect((await http(t.port, 'POST', '/api/pair', { 'content-type': 'application/json', host: 'evil.example.com' }, JSON.stringify({ code, client: 'native' }))).status).toBe(PHONE_REMOTE.misdirected);
      const ws = await http(t.port, 'GET', '/ws', { host: awayHost, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' });
      expect(ws.status).not.toBe(101);
      expect(t.store.devices()).toHaveLength(0);
    } finally { await t.close(); }
  });

  it('only a loopback connection counts as the away route; a Host typed by someone else on the network does not', () => {
    const req = (addr: string, host: string) => ({ headers: { host }, socket: { remoteAddress: addr } }) as unknown as IncomingMessage;
    expect(isAwayRequest(req('127.0.0.1', awayHost), awayHost)).toBe(true);
    expect(isAwayRequest(req('192.168.1.9', awayHost), awayHost)).toBe(false);
    expect(isAwayRequest(req('127.0.0.1', 'other.example.com'), awayHost)).toBe(false);
    expect(isAwayRequest(req('127.0.0.1', awayHost), undefined)).toBe(false);
    expect(viaOf(req('127.0.0.1', awayHost), awayHost)).toBe('away');
    expect(viaOf(req('127.0.0.1', 'x.ts.net'), awayHost)).toBe('tailscale');
  });

  it('the QR for the away address names exactly that address', () => {
    const s = { port: 47624, lanUrls: [], tailscale: { running: false } };
    expect(pairingBase(s, 'away', false, 'https://mac.example.com')).toBe('https://mac.example.com');
    expect(pairingBase(s, 'away', false, undefined)).toBeUndefined();
  });
});

describe('IDX-1185: harden today', () => {
  it('refuses a Funnel-shaped request, a wrong Serve login, a forged or idle token, a wrong Host and Origin, and a reused or expired pairing code, and changes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-harden-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const pairing = new PairingCodes(() => now);
    let now = 1_000_000;
    let login: string | undefined = 'owner@example.com';
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing, staticDir: null, now: () => now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', macLogin: () => login,
      guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, 'mac.tail1.ts.net']),
    });
    const origin = `http://127.0.0.1:${port}`;
    const json = { origin, 'content-type': 'application/json' };
    try {
      const issued = pairing.issue();
      const before = JSON.stringify(store.devices());
      const funnel = await http(port, 'POST', '/api/pair', { ...json, 'tailscale-funnel-request': '?1' }, JSON.stringify({ code: issued.code }));
      expect(funnel.status).toBe(PHONE_REMOTE.http.forbidden);
      expect(isFunnelRequest({ headers: { tailscale_funnel_request: '?1' } } as unknown as IncomingMessage)).toBe(true);
      const wrongLogin = await http(port, 'POST', '/api/pair', { ...json, host: 'mac.tail1.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': 'other@example.com' }, JSON.stringify({ code: issued.code }));
      expect(wrongLogin.status).toBe(PHONE_REMOTE.http.forbidden);
      const noLogin = await http(port, 'GET', '/', { host: 'mac.tail1.ts.net', 'x-forwarded-proto': 'https' });
      expect(noLogin.status).toBe(PHONE_REMOTE.http.forbidden);
      expect(serveLoginOk({ headers: { 'tailscale-user-login': 'other@example.com' }, socket: { remoteAddress: '192.168.1.9' } } as unknown as IncomingMessage, 'owner@example.com')).toBe(true);
      expect(JSON.stringify(store.devices())).toBe(before);
      expect(pairing.consume(issued.code, 'later')).toBe('ok');

      const again = pairing.issue();
      now = 5_000;
      expect((await http(port, 'POST', '/api/pair', json, JSON.stringify({ code: again.code, name: 'iPhone' }))).status).toBe(PHONE_REMOTE.http.ok);
      const devicesAfterPair = store.devices();
      expect((await http(port, 'POST', '/api/pair', json, JSON.stringify({ code: again.code }))).status).toBe(PHONE_REMOTE.http.forbidden);
      expect(store.devices()).toHaveLength(devicesAfterPair.length);

      const stale = pairing.issue();
      now = 9_000 + PHONE_REMOTE.pairing.ttlMs;
      expect((await http(port, 'POST', '/api/pair', json, JSON.stringify({ code: stale.code }))).status).toBe(PHONE_REMOTE.http.gone);
      expect(store.devices()).toHaveLength(devicesAfterPair.length);

      const added = store.add('Native', now)!;
      const forged = 'ab'.repeat(32);
      expect((await http(port, 'GET', '/', { authorization: `Bearer ${forged}` })).status).toBe(PHONE_REMOTE.http.unauthorized);
      expect(store.find(added.token)?.id).toBe(added.device.id);
      const bearer = await http(port, 'GET', '/', { authorization: `Bearer ${added.token}` });
      expect(bearer.status).toBe(PHONE_REMOTE.http.unavailable);

      const web = store.add('Web', now)!;
      store.touch(web.device.id, now, 'tailscale');
      const cookie = `${PHONE_REMOTE.cookieName}=${web.token}`;
      expect(cookieFresh(store.find(web.token)!, now)).toBe(true);
      expect((await http(port, 'GET', '/', { cookie })).status).toBe(PHONE_REMOTE.http.unavailable);
      now += PHONE_REMOTE.cookieIdleMs + 1;
      expect((await http(port, 'GET', '/', { cookie })).status).toBe(PHONE_REMOTE.http.unauthorized);
      expect(store.find(web.token)?.name).toBe('Web');

      const badHost = await http(port, 'POST', '/api/pair', { host: 'evil.example', origin: 'http://evil.example', 'content-type': 'application/json' }, JSON.stringify({ code: 'UNUSED' }));
      expect(badHost.status).toBe(PHONE_REMOTE.misdirected);
      const badOrigin = await http(port, 'POST', '/api/pair', { origin: 'https://evil.example', 'content-type': 'application/json' }, JSON.stringify({ code: pairing.issue().code }));
      expect(badOrigin.status).toBe(PHONE_REMOTE.http.forbidden);
      expect(store.devices().map((d) => d.id).sort()).toEqual([...devicesAfterPair.map((d) => d.id), added.device.id, web.device.id].sort());
      login = undefined;
    } finally {
      await gw.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('phone store', () => {
  it('keeps only a hash of each device token and finds the device by it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-store-'));
    const db = openDatabase(join(dir, 'idx.db'));
    try {
      const store = new PhoneStore(db);
      expect(store.config()).toEqual({ enabled: false, lan: false, port: PHONE_REMOTE.defaultPort });
      const added = store.add('iPhone', 1)!;
      const dump = JSON.stringify(db.prepare('SELECT * FROM settings').all());
      expect(dump).not.toContain(added.token);
      expect(store.find(added.token)?.id).toBe(added.device.id);
      // A token one character off (never the same character: a token ending in 0 made this flaky).
      expect(store.find(`${added.token.slice(0, -1)}${added.token.endsWith('0') ? '1' : '0'}`)).toBeNull();
      expect(store.find('')).toBeNull();
      for (let i = 1; i < PHONE_REMOTE.maxDevices; i += 1) store.add(`p${i}`, 1);
      expect(store.add('one too many', 1)).toBeNull();
      expect(store.remove(added.device.id)).toBe(true);
      expect(store.find(added.token)).toBeNull();
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------- end to end: a real host, its gateway on a free loopback port, a fake phone ----------

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; body: string }
function http(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    r.on('error', fail);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

describe('phone gateway end to end', () => {
  let dataDir: string;
  let phoneDir: string;
  let host: RunningHost | null = null;
  let desk: RpcClient | null = null;
  const phones: WebSocket[] = [];
  let tsName: string | null = null;
  let tsServing = false;
  let tsLogin: string | null = null;
  /** IDX-1344: this Mac's home addresses and Bonjour name for the test (lan mode lists them). */
  let lanIps: string[] = ['192.168.1.4'];
  let tsCalls = 0;
  let tsFail = false;
  const tailscale = async (port: number): Promise<PhoneTailscale> => (tsCalls += 1, tsFail ? Promise.reject(new Error('tailscale gone')) : tsName
    ? { installed: true, running: true, dnsName: tsName, serving: tsServing, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port), ...(tsLogin ? { selfLogin: tsLogin } : {}) }
    : { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) });

  beforeEach(async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-e2e-')));
    phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone app</title><div id="root"></div>');
    writeFileSync(join(phoneDir, 'assets', 'app.js'), 'console.log("app")');
    process.env[ENV_PHONE_LOOPBACK_PAIRING] = '1';
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir, phoneTailscale: tailscale, phoneLan: { addresses: () => lanIps, localHostName: () => 'studio' },
      drivers: { claude: (sessionId) => new FakeDriver(sessionId, { autoReply: true, permissionPrefix: '!permission' }) },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
  });
  afterEach(async () => {
    tsName = null;
    tsServing = false;
    tsLogin = null;
    tsFail = false;
    tsCalls = 0;
    lanIps = ['192.168.1.4'];
    delete process.env[ENV_PHONE_LOOPBACK_PAIRING];
    for (const w of phones.splice(0)) { try { w.terminate(); } catch { /* never opened */ } }
    desk?.close();
    await host?.close();
    host = null;
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function enable(): Promise<number> {
    // freePort() closes its probe before the host binds, so under load another test file can take that port in between and the host
    // (correctly) falls back to the next one. Ask again with a fresh port; the strict check below still runs on the port that stuck.
    let port = 0;
    let s = await desk!.call('phone.configure', { enabled: true, port: (port = await freePort()) });
    for (let tries = 0; s.port !== port && tries < 8; tries += 1) s = await desk!.call('phone.configure', { enabled: true, port: (port = await freePort()) });
    expect(s).toMatchObject({ enabled: true, lan: false, listening: 'loopback', port, lanUrls: [] });
    return port;
  }

  async function pair(port: number): Promise<string> {
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    expect(p.url).toBe(`http://127.0.0.1:${port}/pair`);
    expect(p.qr.length).toBeGreaterThan(20);
    const r = await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: p.code, name: 'Test phone' }));
    expect(r.status).toBe(200);
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    return cookie.split(';')[0]!;
  }

  function phone(port: number, cookie: string | null, origin = `http://127.0.0.1:${port}`): WebSocket {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin, ...(cookie ? { cookie } : {}) } });
    phones.push(ws);
    ws.on('error', () => undefined);
    return ws;
  }

  it('IDX-1113: the away address must be https on the internet; it is shown in the status and can be removed', async () => {
    await enable();
    for (const bad of ['http://mac.example.com', 'https://192.168.1.4', 'https://mac.tail1.ts.net', 'https://mac.example.com/pair', 'mac.example.com', 'https://u:p@mac.example.com']) {
      await expect(desk!.call('phone.configure', { away: bad }), bad).rejects.toThrow();
    }
    expect((await desk!.call('phone.status', {})).awayAddress).toBeUndefined();
    const set = await desk!.call('phone.configure', { away: ' https://Mac.Example.com/ ' });
    expect(set.awayAddress).toBe('https://mac.example.com');
    const p = await desk!.call('phone.startPairing', { via: 'away' });
    expect(p.url).toBe('https://mac.example.com/pair');
    expect((await desk!.call('phone.configure', { away: null })).awayAddress).toBeUndefined();
    await expect(desk!.call('phone.startPairing', { via: 'away' })).rejects.toThrow();
  });

  it('is off by default: no listener, nothing to pair', async () => {
    const s = await desk!.call('phone.status', {});
    // IDX-1364: a test host is a dev build: its own default port, so it never takes the regular app's or Nightly's.
    expect(s).toMatchObject({ enabled: false, listening: 'off', port: PHONE_REMOTE.channelPorts.dev, devices: [] });
    await expect(desk!.call('phone.startPairing', { via: 'tailscale' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('shows only the pairing page and refuses everything else until a phone is paired', async () => {
    const port = await enable();
    const root = await http(port, 'GET', '/');
    expect(root.status).toBe(401);
    expect(root.body).toContain(PHONE_REMOTE.pairPage.title);
    expect(root.body).not.toContain('phone app');
    expect(root.headers['content-security-policy']).toMatch(/script-src 'nonce-/);
    writeFileSync(join(phoneDir, 'manifest.webmanifest'), '{"name":"x"}');
    expect((await http(port, 'GET', '/manifest.webmanifest')).status).toBe(200);
    const asset = await http(port, 'GET', '/assets/app.js');
    expect(asset.status).toBe(401);
    expect(asset.body).not.toContain('console.log');
    const ws = phone(port, null);
    const code = await new Promise<number>((ok) => { ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); });
    expect(code).toBe(401);
    // Home Wi-Fi is off: no LAN address to pair through.
    await expect(desk!.call('phone.startPairing', { via: 'lan' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('pairs once with the code, refuses a cross-site or reused code, and counts the phone', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const body = JSON.stringify({ code: p.code, name: 'x' });
    expect((await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, body)).status).toBe(403);
    expect((await http(port, 'POST', '/api/pair', { origin: 'https://evil.example', 'content-type': 'application/json' }, body)).status).toBe(403);
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: 'WRONG234' }))).status).toBe(403);
    const changed: number[] = [];
    desk!.on('phone.changed', (s) => changed.push(s.devices.length));
    const ok = await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body);
    expect(ok.status).toBe(200);
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body)).status).toBe(403);
    await waitFor(() => changed.includes(1));
    const s = await desk!.call('phone.status', {});
    expect(s.devices).toHaveLength(1);
    expect(s.devices[0]).toMatchObject({ name: 'x', lastVia: 'tailscale' });
  });

  it('serves the app to a paired phone and never a file outside it', async () => {
    const port = await enable();
    const cookie = await pair(port);
    const index = await http(port, 'GET', '/', { cookie });
    expect(index.status).toBe(200);
    expect(index.body).toContain('phone app');
    expect(index.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect((await http(port, 'GET', '/assets/app.js', { cookie })).body).toContain('console.log');
    const escape = await http(port, 'GET', '/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/hosts', { cookie });
    expect(escape.body).toContain('phone app');
    expect((await http(port, 'GET', '/pair', { cookie })).status).toBe(302);
  });

  it('passes the allow-list through, refuses the rest, forwards chat events, and stops at once when removed', async () => {
    const port = await enable();
    const cookie = await pair(port);
    // A socket from another site's page is refused even with the cookie.
    const cross = phone(port, cookie, 'https://evil.example');
    expect(await new Promise<number>((ok) => { cross.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); cross.on('open', () => ok(101)); })).toBe(403);

    const ws = phone(port, cookie);
    const c = createRpcClient(ws);
    await c.ready;
    expect((await c.call('host.ping', {})).pong).toBe(true);
    await expect(c.call('settings.get', {})).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    await expect(c.call('phone.status', {})).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    const project = await c.call('project.createSandbox', {});
    expect(project).toMatchObject({ kind: 'sandbox', quick: false });
    // IDX-1113: Bypass is refused without the phone's confirmation; with it, the chat runs in Bypass and says which phone turned it on.
    await expect(c.call('session.create', { projectId: project.id, kind: 'claude', permissionMode: 'bypass' })).rejects.toThrow(GUARD_COPY.bypassConfirm);
    await expect(c.call('session.create', { projectId: project.id, kind: 'claude', permissionMode: 'auto' })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    const notices = async (id: string): Promise<string[]> => (await desk!.call('session.messages', { id })).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice').map((p) => (p as { title?: string }).title ?? ''));
    const calm = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    expect((await c.call('session.setMode', { id: calm.id, mode: 'plan' })).permissionMode).toBe('plan');
    expect((await notices(calm.id)).some((t) => t.includes('Run without asking'))).toBe(false);
    await expect(c.call('session.setMode', { id: calm.id, mode: 'bypass' })).rejects.toThrow(GUARD_COPY.bypassConfirm);
    expect((await c.call('session.setMode', { id: calm.id, mode: 'bypass', confirmBypass: true, phoneName: 'Hacker' } as never)).permissionMode).toBe('bypass');
    expect((await notices(calm.id)).filter((t) => t === 'Run without asking turned on from Test phone')).toHaveLength(1);
    expect((await notices(calm.id)).some((t) => t.includes('Hacker'))).toBe(false);
    expect((await c.call('session.setMode', { id: calm.id, mode: 'ask' })).permissionMode).toBe('ask');
    const started = await c.call('session.create', { projectId: project.id, kind: 'claude', permissionMode: 'bypass', confirmBypass: true } as never);
    expect(started.permissionMode).toBe('bypass');
    expect((await notices(started.id)).filter((t) => t === 'Run without asking turned on from Test phone')).toHaveLength(1);
    await expect(c.call('session.quickStart', { permissionMode: 'bypass' })).rejects.toThrow(GUARD_COPY.bypassConfirm);
    const quick = await c.call('session.quickStart', { permissionMode: 'bypass', confirmBypass: true } as never);
    expect(quick.session.permissionMode).toBe('bypass');
    expect((await notices(quick.session.id)).filter((t) => t === 'Run without asking turned on from Test phone')).toHaveLength(1);
    expect((await c.call('safety.get', {})).bypassConfirmed[project.id]).toBe(true);
    // IDX-1335: the Mac's switch is on by default; turned off, the same call is refused; back on, it works again.
    expect((await desk!.call('phone.status', {})).bypassFromPhone).toBe(true);
    expect((await desk!.call('phone.configure', { bypassFromPhone: false })).bypassFromPhone).toBe(false);
    await expect(c.call('session.setMode', { id: calm.id, mode: 'bypass', confirmBypass: true } as never)).rejects.toThrow(GUARD_COPY.bypassOnMac);
    expect((await desk!.call('phone.configure', { bypassFromPhone: true })).bypassFromPhone).toBe(true);
    expect((await c.call('session.setMode', { id: calm.id, mode: 'bypass', confirmBypass: true } as never)).permissionMode).toBe('bypass');
    expect((await c.call('session.setMode', { id: calm.id, mode: 'ask' })).permissionMode).toBe('ask');
    await expect(c.call('safety.set', { alwaysBypass: true })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    const events: string[] = [];
    c.on('session.event', (e) => events.push(e.event.type));
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    expect(session.permissionMode).toBe('ask');
    await c.call('session.send', { id: session.id, input: { text: 'hello from the phone' } });
    await waitFor(() => events.includes('message'));
    const { messages } = await c.call('session.messages', { id: session.id });
    expect(messages.some((m) => m.role === 'user')).toBe(true);
    expect((await desk!.call('phone.status', {})).devices[0]?.connected).toBe(1);

    const deviceId = (await desk!.call('phone.status', {})).devices[0]!.id;
    const closed = new Promise<void>((ok) => ws.on('close', () => ok()));
    await desk!.call('phone.revoke', { deviceId });
    await closed;
    const again = phone(port, cookie);
    expect(await new Promise<number>((ok) => { again.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); again.on('open', () => ok(101)); })).toBe(401);
    expect((await http(port, 'GET', '/', { cookie })).status).toBe(401);
  });

  it('IDX-1113: a phone starts a chat with no project (session.quickStart), then sends the first message', async () => {
    const port = await enable();
    const cookie = await pair(port);
    const c = createRpcClient(phone(port, cookie));
    await c.ready;
    const q = await c.call('session.quickStart', { kind: 'claude', permissionMode: 'ask', firstPrompt: 'hello from the phone' });
    expect(q.project.quick).toBe(true);
    expect(q.session.permissionMode).toBe('ask');
    await c.call('session.send', { id: q.session.id, input: { text: 'hello from the phone' } });
    const { messages } = await c.call('session.messages', { id: q.session.id });
    expect(messages.some((m) => m.role === 'user')).toBe(true);
  });

  it('slows down a phone that floods the host', async () => {
    const port = await enable();
    const cookie = await pair(port);
    const ws = phone(port, cookie);
    const c = createRpcClient(ws);
    await c.ready;
    const results = await Promise.allSettled(Array.from({ length: PHONE_REMOTE.limits.burst + 10 }, () => c.call('host.ping', {})));
    expect(results.filter((r) => r.status === 'rejected').length).toBeGreaterThan(0);
  });

  it('turning it off closes the listener', async () => {
    const port = await enable();
    const off = await desk!.call('phone.configure', { enabled: false });
    expect(off.listening).toBe('off');
    await expect(http(port, 'GET', '/')).rejects.toThrow();
  });

  // ---- security review fixes (IDX-624 review, 27 Oct) ----
  const statusOf = (ws: WebSocket): Promise<number> => new Promise((ok) => { ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); });

  it('1. DNS rebinding: any Host or X-Forwarded-Host that is not this Mac gets 421, and a right code is not used up', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const evil = `evil.example:${port}`;
    const body = JSON.stringify({ code: p.code, name: 'rebind' });
    const reb = await http(port, 'POST', '/api/pair', { host: evil, origin: `http://${evil}`, 'content-type': 'application/json' }, body);
    expect(reb.status).toBe(PHONE_REMOTE.misdirected);
    expect(reb.headers['set-cookie']).toBeUndefined();
    expect((await http(port, 'GET', '/', { host: evil })).status).toBe(PHONE_REMOTE.misdirected);
    expect((await http(port, 'GET', '/', { 'x-forwarded-host': 'evil.example' })).status).toBe(PHONE_REMOTE.misdirected);
    expect((await http(port, 'GET', '/', { host: `192.168.1.5:${port}` })).status).toBe(PHONE_REMOTE.misdirected); // LAN names only in home Wi-Fi mode
    // the ws client sends Host 127.0.0.1:port; a rebinding page's socket carries its own Host
    const raw = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { host: evil, origin: `http://${evil}` } });
    phones.push(raw); raw.on('error', () => undefined);
    expect(await statusOf(raw)).toBe(PHONE_REMOTE.misdirected);
    // Right Host but a foreign Origin: refused too.
    expect((await http(port, 'POST', '/api/pair', { origin: `http://${evil}`, 'content-type': 'application/json' }, body)).status).toBe(PHONE_REMOTE.http.forbidden);
    // The code was never used: the real phone still pairs with it.
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body)).status).toBe(PHONE_REMOTE.http.ok);
  });

  it("1b. the Mac's Tailscale name is accepted (Host and Origin), once Tailscale reports it", async () => {
    tsName = 'mac.tail1.ts.net';
    tsServing = true;
    tsLogin = 'owner@example.com';
    const port = await enable();
    await desk!.call('phone.status', {}); // fresh probe
    const serveHeaders = { host: 'mac.tail1.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': 'owner@example.com' };
    const viaServe = await http(port, 'GET', '/', serveHeaders);
    expect(viaServe.status).toBe(PHONE_REMOTE.http.unauthorized); // the pairing page, not 421
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    expect(p.url).toBe('https://mac.tail1.ts.net/pair');
    const r = await http(port, 'POST', '/api/pair', { ...serveHeaders, origin: 'https://mac.tail1.ts.net', 'content-type': 'application/json' }, JSON.stringify({ code: p.code }));
    expect(r.status).toBe(PHONE_REMOTE.http.ok);
    expect(String(r.headers['set-cookie'])).toMatch(/Secure/);
  });

  describe('IDX-1683: Tailscale login learned after the host started', () => {
    const serve = (login: string) => ({ host: 'mac.tail1.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': login });
    const start = async (): Promise<number> => {
      tsName = 'mac.tail1.ts.net'; tsServing = true; tsLogin = null; // Tailscale signed in only later: the host starts with no login
      const port = await enable();
      await desk!.call('phone.status', {});
      return port;
    };

    it('a Serve request with the matching header passes once the fresh probe confirms the login, without Settings being opened', async () => {
      const port = await start();
      tsLogin = 'owner@example.com';
      expect((await http(port, 'GET', '/', serve('owner@example.com'))).status).toBe(PHONE_REMOTE.http.unauthorized); // the pairing page, not 403
    });

    it('a header that the fresh probe does not confirm is still 403', async () => {
      const port = await start();
      tsLogin = 'owner@example.com';
      expect((await http(port, 'GET', '/', serve('someone-else@example.com'))).status).toBe(PHONE_REMOTE.http.forbidden);
    });

    it('a probe failure stays a refusal, even for a header that would match', async () => {
      const port = await start();
      tsLogin = 'owner@example.com';
      tsFail = true;
      expect((await http(port, 'GET', '/', serve('owner@example.com'))).status).toBe(PHONE_REMOTE.http.forbidden);
    });

    it('the probe is rate limited: a burst of unconfirmed requests reads Tailscale at most once', async () => {
      const port = await start();
      tsLogin = null;
      const before = tsCalls;
      await Promise.all(Array.from({ length: 6 }, () => http(port, 'GET', '/', serve('owner@example.com'))));
      expect(tsCalls - before).toBeLessThanOrEqual(1);
      await http(port, 'GET', '/', serve('owner@example.com'));
      expect(tsCalls - before).toBeLessThanOrEqual(1);
    });
  });

  it('2. X-Forwarded-For is never trusted: a forged one cannot reset the per-address limit', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresPerAddress; i += 1) {
      await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${i}` }, JSON.stringify({ code: 'WRONG234' }));
    }
    const r = await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, JSON.stringify({ code: p.code }));
    expect(r.status).toBe(PHONE_REMOTE.http.tooMany);
  });

  it('3. a lockout is shown in Settings and a new code clears it', async () => {
    const port = await enable();
    await desk!.call('phone.startPairing', { via: 'tailscale' });
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresTotal; i += 1) {
      await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: 'WRONG234' }));
    }
    expect((await desk!.call('phone.status', {})).pairingLocked).toBe(true);
    const fresh = await desk!.call('phone.startPairing', { via: 'tailscale' });
    expect((await desk!.call('phone.status', {})).pairingLocked).toBeUndefined();
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: fresh.code }))).status).toBe(PHONE_REMOTE.http.ok);
  });

  it('5. Always allow from the phone is allowed and logged as from the phone', async () => {
    const port = await enable();
    const c = createRpcClient(phone(port, await pair(port)));
    await c.ready;
    const project = await c.call('project.createSandbox', {});
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    const perms: string[] = [];
    c.on('session.event', (e) => { if (e.event.type === 'permission' && !e.event.permission.resolvedAs) perms.push(e.event.permission.id); });
    await c.call('session.send', { id: session.id, input: { text: '!permission run it' } });
    await waitFor(() => perms.length > 0);
    await c.call('session.answerPermission', { id: session.id, permissionId: perms[0]!, decision: 'always', phoneName: 'Hacker', phonePath: 'lan' });
    let entry: unknown = null;
    for (let i = 0; i < 100 && !entry; i += 1) {
      entry = (await desk!.call('approvals.log', {})).entries.find((e) => e.id === perms[0] && e.outcome === 'you-allowed') ?? null;
      if (!entry) await new Promise((r) => setTimeout(r, 20));
    }
    expect(entry).toMatchObject({ via: 'phone', always: true, outcome: 'you-allowed' });
    const transcript = await desk!.call('session.messages', { id: session.id });
    const titles = transcript.messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice').map((p) => (p as { title?: string }).title ?? ''));
    expect(titles.some((t) => t.includes('Test phone through Tailscale'))).toBe(true);
    expect(titles.some((t) => t.includes('Hacker'))).toBe(false);
  });

  it('6. a phone cannot start a chat on an account of another CLI (kind gemini with a Claude account)', async () => {
    const port = await enable();
    const c = createRpcClient(phone(port, await pair(port)));
    await c.ready;
    const project = await c.call('project.createSandbox', {});
    await expect(c.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'personal' })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    await expect(c.call('session.create', { projectId: project.id, kind: 'gemini' })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
  });

  it('7. a missing icon or asset is 404, never the app page', async () => {
    const port = await enable();
    const icon = await http(port, 'GET', '/icon.png');
    expect(icon.status).toBe(PHONE_REMOTE.http.notFound);
    expect(icon.body).not.toContain('phone app');
    const cookie = await pair(port);
    expect((await http(port, 'GET', '/assets/missing.js', { cookie })).status).toBe(PHONE_REMOTE.http.notFound);
    expect((await http(port, 'GET', '/some/route', { cookie })).body).toContain('phone app');
  });

  // ---------- IDX-674 P1: the native app (bearer device token, no browser Origin) ----------

  async function pairNative(port: number, headers: Record<string, string> = {}): Promise<Reply> {
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    return http(port, 'POST', '/api/pair', { 'content-type': 'application/json', ...headers }, JSON.stringify({ code: p.code, name: 'Native phone', client: PHONE_REMOTE.native.pairClient }));
  }
  function nativeSocket(port: number, token: string | null, extra: Record<string, string> = {}, path = '/ws'): WebSocket {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra } });
    phones.push(ws);
    ws.on('error', () => undefined);
    return ws;
  }
  const opened = (ws: WebSocket): Promise<number> => new Promise((ok) => { ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); });

  it('IDX-674: the native app pairs without an Origin and gets its token in the body, never a cookie', async () => {
    const port = await enable();
    const r = await pairNative(port);
    expect(r.status).toBe(200);
    expect(r.headers['set-cookie']).toBeUndefined();
    const body = JSON.parse(r.body) as { ok: boolean; token: string; deviceId: string };
    expect(body.ok).toBe(true);
    expect(body.token).toMatch(/^[0-9a-f]{64}$/);
    const s = await desk!.call('phone.status', {});
    expect(s.devices).toHaveLength(1);
    expect(s.devices[0]).toMatchObject({ id: body.deviceId, name: 'Native phone' });
    // Without the native flag, no Origin is still refused (a browser always sends one).
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    expect((await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, JSON.stringify({ code: p.code, name: 'x' }))).status).toBe(403);
  });

  it('IDX-674: a page on another site cannot pair as the native app (its Origin is checked)', async () => {
    const port = await enable();
    const r = await pairNative(port, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
    expect(r.body).not.toMatch(/[0-9a-f]{64}/);
    expect((await desk!.call('phone.status', {})).devices).toHaveLength(0);
  });

  it('IDX-1335: a native phone that registered a step-up key turns on Run without asking only with a fresh signed challenge for that chat, once', async () => {
    const port = await enable();
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const stepUpKey = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
    const sign = (b64: string): string => createSign('SHA256').update(Buffer.from(b64, 'base64')).sign(privateKey).toString('base64');
    const code = (await desk!.call('phone.startPairing', { via: 'tailscale' })).code;
    const r = await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, JSON.stringify({ code, name: 'Native phone', client: PHONE_REMOTE.native.pairClient, stepUpKey }));
    const body = JSON.parse(r.body) as { token: string; stepUp?: { macId: string } };
    expect(body.stepUp?.macId).toMatch(/^[a-z2-7]{32}$/);
    expect((await desk!.call('phone.status', {})).devices[0]?.stepUp).toBe(true);
    const c = createRpcClient(nativeSocket(port, body.token));
    await c.ready;
    const project = await c.call('project.createSandbox', {});
    const chat = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    const other = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    const start = (target: string) => c.call('phone.stepUp.start', { action: 'setMode', target } as never) as Promise<{ id: string; message: string }>;
    // The switch is on by default. The bare flag proves nothing for a phone with a key.
    await expect(c.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never)).rejects.toThrow(GUARD_COPY.bypassConfirm);
    // A challenge for one chat does not move another.
    const forChat = await start(chat.id);
    await expect(c.call('session.setMode', { id: other.id, mode: 'bypass', stepUp: { id: forChat.id, signature: sign(forChat.message) } } as never)).rejects.toThrow(GUARD_COPY.bypassStepUpFailed);
    // One attempt per challenge: the right chat with the spent challenge fails too.
    await expect(c.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: forChat.id, signature: sign(forChat.message) } } as never)).rejects.toThrow(GUARD_COPY.bypassStepUpFailed);
    const fresh = await start(chat.id);
    const proof = { id: fresh.id, signature: sign(fresh.message) };
    expect((await c.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: proof } as never)).permissionMode).toBe('bypass');
    expect((await c.call('session.setMode', { id: chat.id, mode: 'ask' })).permissionMode).toBe('ask');
    // Replay of the proof that worked.
    await expect(c.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: proof } as never)).rejects.toThrow(GUARD_COPY.bypassStepUpFailed);
    await desk!.call('phone.configure', { bypassFromPhone: false });
    await expect(start(chat.id)).rejects.toThrow(PHONE_REMOTE.copy.bypassOnMac);
  });

  it('IDX-674: a bearer socket works through the same allow-list; a wrong token is 401; Remove closes it', async () => {
    const port = await enable();
    const { token } = JSON.parse((await pairNative(port)).body) as { token: string };
    const ws = nativeSocket(port, token);
    const c = createRpcClient(ws);
    await c.ready;
    expect((await c.call('host.ping', {})).pong).toBe(true);
    await expect(c.call('settings.get', {})).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    expect((await desk!.call('phone.status', {})).devices[0]?.connected).toBe(1);
    // The same token over HTTP (Authorization header) is a paired device too.
    expect((await http(port, 'GET', '/', { authorization: `Bearer ${token}` })).status).toBe(200);

    const wrong = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    expect(await opened(nativeSocket(port, wrong))).toBe(401);
    expect(await opened(nativeSocket(port, null))).toBe(403); // no Origin and no token: not the native app, not a page
    expect(await opened(nativeSocket(port, 'not-hex'))).toBe(403);
    // A bearer socket that names another site's Origin is refused.
    expect(await opened(nativeSocket(port, token, { origin: 'https://evil.example' }))).toBe(403);
    // Its own Origin (iOS may add one) is fine.
    const own = nativeSocket(port, token, { origin: `http://127.0.0.1:${port}` });
    expect(await opened(own)).toBe(101);
    own.terminate();

    const deviceId = (await desk!.call('phone.status', {})).devices[0]!.id;
    const closed = new Promise<number>((ok) => ws.on('close', (code) => ok(code)));
    await desk!.call('phone.revoke', { deviceId });
    await closed;
    expect(await opened(nativeSocket(port, token))).toBe(401);
  });

  it('IDX-746: /api/info answers without a pairing, says only versions and ids, and still obeys the Host check', async () => {
    const port = await enable();
    const r = await http(port, 'GET', PHONE_COMPAT.infoPath);
    expect(r.status).toBe(200);
    const info = JSON.parse(r.body) as Record<string, unknown>;
    expect(info).toMatchObject({ app: 'idx', hostVersion: HOST_VERSION, protocol: PHONE_COMPAT.protocol, pairing: { native: true } });
    expect(info.features).toEqual(PHONE_COMPAT.features.map((f) => f.id));
    // Nothing but those facts: no paths, names, chats.
    // IDX-1347: plus where the sealed home Wi-Fi path is and this Mac's link id (bound into the seal; not a secret).
    // IDX-1356: plus this Mac's public find id (the same one its Bonjour advert carries), so a QR and a found pairing are one entry.
    expect(Object.keys(info).sort()).toEqual(['app', 'features', 'find', 'hostVersion', 'link', 'pairing', 'phone', 'protocol']);
    expect(Object.keys(info.link as object).sort()).toEqual(['path', 'room']);
    expect(info.find).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect((await http(port, 'GET', PHONE_COMPAT.infoPath, { host: 'evil.example' })).status).toBe(421);
  });

  it('IDX-746: native pairing sends the phone version and gets the Mac\'s version and features back', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const body = JSON.stringify({ code: p.code, name: 'Native phone', client: 'native', appVersion: '0.1.56', protocol: PHONE_COMPAT.protocol, features: ['chat.core'] });
    const r = await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, body);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ ok: true, hostVersion: HOST_VERSION, protocol: PHONE_COMPAT.protocol });
    // A wrong code still says exactly `wrong` (the phone shows "Wrong code" only for this).
    const bad = await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, JSON.stringify({ code: 'ZZZZZZZZ', name: 'x', client: 'native' }));
    expect(bad.status).toBe(403);
    expect(JSON.parse(bad.body)).toEqual({ error: 'wrong' });
  });

  it('IDX-746: host.hello works through the phone allow-list, tells what this Mac has, and ignores what the phone claims', async () => {
    const port = await enable();
    const { token } = JSON.parse((await pairNative(port)).body) as { token: string };
    const c = createRpcClient(nativeSocket(port, token));
    await c.ready;
    const hello = await c.call('host.hello', { client: 'native', appVersion: '0.1.56', protocol: { current: 9, min: 9 }, features: ['made.up'] });
    expect(hello).toMatchObject({ hostVersion: HOST_VERSION, protocol: PHONE_COMPAT.protocol, phoneMin: null, deprecated: [] });
    expect(hello.features).toEqual(PHONE_COMPAT.features.map((f) => f.id));
    expect(hello.methods).toEqual([...PHONE_REMOTE.methods]);
    expect(hello.events).toEqual([...PHONE_REMOTE.events]);
    // IDX-1134: this hello did not advertise alerts-fcm, so the Android methods stay closed.
    const tokenFcm = 'ExponentPushToken[abcdefghij1234]';
    await expect((c as unknown as { call: (m: string, p: unknown) => Promise<unknown> }).call('phone.alerts.fcm.subscribe', { deviceId: 'x', subscription: { token: tokenFcm, platform: 'android' } })).rejects.toMatchObject({ code: PHONE_COMPAT.notSupportedCode });
    // A malformed hello is a plain InvalidParams, not a crash.
    await expect((c as unknown as { call: (m: string, p: unknown) => Promise<unknown> }).call('host.hello', { client: 'toaster' })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
  });

  // ---------- IDX-1344: the phone follows its owner (the Mac's addresses on every connect) ----------

  const helloParams = (client: 'native' | 'web') => ({ client, appVersion: '0.1.90', protocol: PHONE_COMPAT.protocol, features: [] as string[] });
  type HelloWithAddresses = { addresses?: string[] };

  it('IDX-1344: the pairing reply and every native hello carry the full address list: home, .local, Tailscale (only while serving), away', async () => {
    tsName = 'studio.tail1.ts.net';
    tsServing = true;
    const port = await freePort();
    // Plain home Wi-Fi on: an unsealed phone is told the home addresses only then.
    await desk!.call('phone.configure', { enabled: true, unencryptedHome: true, port, away: 'https://mac.example.com' });
    const want = [`http://192.168.1.4:${port}`, `http://studio.local:${port}`, 'https://studio.tail1.ts.net', 'https://mac.example.com'];
    const paired = JSON.parse((await pairNative(port)).body) as { token: string; addresses: string[] };
    expect(paired.addresses).toEqual(want);
    const c = createRpcClient(nativeSocket(port, paired.token));
    await c.ready;
    expect(((await c.call('host.hello', helloParams('native'))) as HelloWithAddresses).addresses).toEqual(want);
    // The home IP changes and Serve stops: the next hello says so (the phone keeps up without pairing again).
    lanIps = ['192.168.1.9', '10.0.0.7'];
    tsServing = false;
    await desk!.call('phone.status', {}); // reads Tailscale again (the Mac's own Settings page does this)
    await desk!.call('phone.configure', { away: null });
    const c2 = createRpcClient(nativeSocket(port, paired.token));
    await c2.ready;
    expect(((await c2.call('host.hello', helloParams('native'))) as HelloWithAddresses).addresses).toEqual([`http://192.168.1.9:${port}`, `http://studio.local:${port}`, `http://10.0.0.7:${port}`]);
  });

  it('IDX-1344: with home Wi-Fi off, only the Tailscale and away addresses are sent; a web phone\'s hello gets none', async () => {
    tsName = 'studio.tail1.ts.net';
    tsServing = true;
    const port = await enable();
    const { token } = JSON.parse((await pairNative(port)).body) as { token: string; addresses: string[] };
    const c = createRpcClient(nativeSocket(port, token));
    await c.ready;
    expect(((await c.call('host.hello', helloParams('native'))) as HelloWithAddresses).addresses).toEqual(['https://studio.tail1.ts.net']);
    expect(((await c.call('host.hello', helloParams('web'))) as HelloWithAddresses).addresses).toBeUndefined();
  });

  it('IDX-1344: an old phone (0.1.77 decoder) reads the new hello; a second phone pairs while one is paired', async () => {
    const port = await enable();
    const first = JSON.parse((await pairNative(port)).body) as { token: string };
    const second = await pairNative(port);
    expect(second.status).toBe(200);
    const two = JSON.parse(second.body) as { token: string; deviceId: string };
    expect(two.token).not.toBe(first.token);
    expect((await desk!.call('phone.status', {})).devices).toHaveLength(2);
    // Both phones connect at once.
    const a = createRpcClient(nativeSocket(port, first.token));
    const b = createRpcClient(nativeSocket(port, two.token));
    await Promise.all([a.ready, b.ready]);
    const raw = await new Promise<string>((ok) => {
      const ws = nativeSocket(port, first.token);
      ws.on('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.hello', params: { ...helloParams('native'), appVersion: '0.1.77' } })));
      ws.on('message', (d) => ok(String(d)));
    });
    const result = (JSON.parse(raw) as { result: Record<string, unknown> }).result;
    expect(result.hostVersion).toBe(HOST_VERSION);
    expect(Array.isArray(result.addresses)).toBe(true);
    // An old phone's decoder is a plain object schema: the extra field is dropped, the rest reads as before.
    const fixture = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'packages', 'protocol', 'fixtures', 'host', '0.1.84.json'), 'utf8')) as { methods: Record<string, { result: Record<string, unknown> }> };
    expect(validate(fixture.methods['host.hello']!.result, result)).toEqual([]);
  });

  it('IDX-1134: an fcm subscription is visible only to a phone that advertised alerts-fcm, and phone.alerts.get stays webpush', async () => {
    const port = await enable();
    const { token } = JSON.parse((await pairNative(port)).body) as { token: string };
    const c = createRpcClient(nativeSocket(port, token));
    await c.ready;
    const call = (m: string, p: unknown): Promise<Record<string, unknown>> => (c as unknown as { call: (m: string, p: unknown) => Promise<Record<string, unknown>> }).call(m, p);
    const subscription = { token: 'ExponentPushToken[abcdefghij1234]', platform: 'android' };
    await call('host.hello', { client: 'native', appVersion: '0.1.79', protocol: PHONE_COMPAT.protocol, features: ['alerts-fcm'] });
    const saved = await call('phone.alerts.fcm.subscribe', { deviceId: 'other', subscription });
    expect(saved.channels).toEqual(['fcm']);
    const classic = await call('phone.alerts.get', { deviceId: 'other' });
    expect(classic.channels).toEqual([]);
    expect(JSON.stringify(classic)).not.toContain('fcm');
    expect(classic.subscribed).toBe(true);
    const cleared = await call('phone.alerts.fcm.unsubscribe', { deviceId: 'other' });
    expect(cleared).toMatchObject({ subscribed: false, channels: [] });
  });

  it('IDX-746: Settings knows each phone\'s version, flags one that is out of range, and a hello updates it', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const body = JSON.stringify({ code: p.code, name: 'Old phone', client: 'native', appVersion: '0.1.40', protocol: { current: 0, min: 0 } });
    const { token } = JSON.parse((await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, body)).body) as { token: string };
    let dev = (await desk!.call('phone.status', {})).devices[0]!;
    expect(dev).toMatchObject({ appVersion: '0.1.40', compat: 'phone-old' });
    // It updates its app: the next handshake clears the notice. Junk versions are ignored, not stored.
    const c = createRpcClient(nativeSocket(port, token));
    await c.ready;
    await c.call('host.hello', { client: 'native', appVersion: '0.1.60', protocol: PHONE_COMPAT.protocol, features: [] });
    dev = (await desk!.call('phone.status', {})).devices[0]!;
    expect(dev.compat).toBeUndefined();
    await c.call('host.hello', { client: 'native', appVersion: '<script>', protocol: PHONE_COMPAT.protocol, features: [] });
    expect((await desk!.call('phone.status', {})).devices[0]?.appVersion).toBe('0.1.60');
  });

  it('IDX-674: a token in the URL is never accepted', async () => {
    const port = await enable();
    const { token } = JSON.parse((await pairNative(port)).body) as { token: string };
    expect(await opened(nativeSocket(port, null, { origin: `http://127.0.0.1:${port}` }, `/ws?token=${token}`))).toBe(401);
    expect(await opened(nativeSocket(port, null, { origin: `http://127.0.0.1:${port}` }, `/ws?access_token=${token}`))).toBe(401);
    expect((await http(port, 'GET', `/?token=${token}`)).status).toBe(401);
    expect((await http(port, 'GET', `/?access_token=${token}`)).status).toBe(401);
  });
});
