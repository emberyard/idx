import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS, CHAT_FORK } from '@idx/protocol/config';
import { HANDOVER } from '@idx/protocol/config-handover';
import { ForkPack, type Message } from '@idx/protocol/schemas';
import { ContextLedger } from '../src/context/context-ledger.js';
import { turnsOf } from '../src/context/fork-pack.js';
import { acceptsPictures, canResumeKind, fileMentions, messagesInScope, picturePlan, returnLeg, runHandover, type ChainLeg } from '../src/context/handover.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * Coming back to an agent resumes its own provider session and quotes only the turns it missed.
 * Pictures travel when that agent accepts them. A hand-over deletes nothing.
 */

let env: SessionEnv | undefined;
afterEach(async () => {
  if (!env) return;
  await env.sessions.stopAll();
  env.cleanup();
  env = undefined;
});

let seq = 0;
const msg = (role: Message['role'], text: string, images: string[] = []): Message => ({
  id: `m${++seq}`, sessionId: 's', role, ts: seq,
  parts: [...(text ? [{ type: 'text' as const, text }] : []), ...images.map((path) => ({ type: 'image' as const, path }))],
});

function ledgerFor(e: SessionEnv): ContextLedger {
  const store = new SessionStore(e.deps.db);
  return new ContextLedger({
    db: e.deps.db, now: e.deps.now, log: () => undefined,
    getSession: (id) => store.getSession(id), messages: (id, f, l) => store.messagesForLabels(id, f, l), permissions: (id) => store.permissionsOf(id),
    folder: () => e.root, allowed: () => true, changed: () => undefined,
  });
}

const leg = (id: string, profileId: string, kind: string, providerSessionId?: string): ChainLeg => ({
  id, profileId, kind, ...(providerSessionId ? { providerSessionId } : {}), messages: [],
});

describe('who can come back, and what travels', () => {
  const chain: ChainLeg[] = [
    leg('a', ACCOUNTS.defaultIds.claude, 'claude', 'prov-a'),
    leg('b', ACCOUNTS.defaultIds.grok, 'grok', 'prov-b'),
    leg('d', ACCOUNTS.defaultIds.claude, 'claude', 'prov-d'),
    leg('c', ACCOUNTS.defaultIds.claude, 'claude'),
  ];

  it('the latest earlier chat of this agent and account wins, never the one being left', () => {
    expect(returnLeg(chain, ACCOUNTS.defaultIds.claude, 'c', 'claude')?.id).toBe('d');
    expect(returnLeg(chain, ACCOUNTS.defaultIds.claude, 'd', 'claude')?.id).toBe('a');
    expect(returnLeg(chain, ACCOUNTS.defaultIds.claude, 'c', 'grok')).toBeNull();
    expect(returnLeg(chain, ACCOUNTS.defaultIds.grok, 'c')).toMatchObject({ id: 'b' });
    expect(returnLeg([leg('x', ACCOUNTS.defaultIds.claude, 'claude')], ACCOUNTS.defaultIds.claude, 'x', 'claude')).toBeNull();
  });

  it('a resumed session is quoted only for the turns after it', () => {
    const legs: ChainLeg[] = [
      { ...leg('a', 'personal', 'claude', 'p'), messages: [msg('user', 'build the button')] },
      { ...leg('b', 'grok', 'grok', 'g'), messages: [msg('user', 'make it blue')] },
    ];
    expect(messagesInScope(legs, 'a', true).map((m) => m.parts[0])).toEqual([{ type: 'text', text: 'make it blue' }]);
    expect(messagesInScope(legs, 'a', false)).toHaveLength(2);
    expect(messagesInScope(legs, null, false)).toHaveLength(2);
  });

  it('over the picture cap the newest pictures are kept, in order (IDX-1823)', () => {
    const old = Array.from({ length: HANDOVER.picturesMax }, (_, i) => `/tmp/old${i}.png`);
    const msgs = [msg('user', 'earlier', old), msg('user', 'latest', ['/tmp/newest.png'])];
    const plan = picturePlan(msgs, true, () => true);
    expect(plan.send).toHaveLength(HANDOVER.picturesMax);
    expect(plan.send.at(-1)).toBe('/tmp/newest.png');
    expect(plan.send[0]).toBe('/tmp/old1.png');
    expect(plan.handled.has('/tmp/old0.png')).toBe(false);
    expect(plan.handled.has('/tmp/newest.png')).toBe(true);
  });

  it('a picture is sent only when the file is still here and this agent accepts pictures', () => {
    const here = msg('user', 'see', ['/tmp/dot.png', '/tmp/gone.png']);
    const yes = picturePlan([here], true, (p) => p.endsWith('dot.png'));
    expect(yes.send).toEqual(['/tmp/dot.png']);
    expect(yes.lines).toEqual([HANDOVER.copy.pictureSent('dot.png'), HANDOVER.copy.pictureGone('gone.png')]);
    expect(yes.lines.join('\n')).not.toContain('/tmp/');
    const no = picturePlan([here], false, () => true);
    expect(no.send).toEqual([]);
    expect(no.lines).toEqual([]);
    expect(no.handled.size).toBe(0);
    const ask = turnsOf([here], no.handled)[0]?.ask ?? '';
    expect(ask).toContain(CHAT_FORK.copy.pack.pictures(2));
    expect(ask).not.toContain('/tmp/dot.png');
    expect(acceptsPictures('claude')).toBe(true);
    expect(acceptsPictures('codex')).toBe(false);
    expect(acceptsPictures('dsh')).toBe(false);
    expect(canResumeKind('claude')).toBe(true);
    expect(canResumeKind('codex')).toBe(true);
    expect(canResumeKind('dsh')).toBe(false);
    expect(canResumeKind('shell')).toBe(false);
  });

  it('a file mention after the carried pack is kept; one only inside the pack is not', () => {
    const P = CHAT_FORK.copy.pack;
    const nested = `${P.heading('Claude', 'T', 'c')}\n\n## ${P.turns}\n${P.me}: old @/tmp/hidden.txt\n\n${P.next}\nplease read @/tmp/keep.txt`;
    const found = fileMentions([msg('user', nested)], (p) => p === '/tmp/keep.txt' || p === '/tmp/hidden.txt');
    expect(found).toEqual(['/tmp/keep.txt']);
  });
});

describe('coming back to an agent', () => {
  it('resumes that agent’s own session, quotes only what it missed, and sends the picture', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true });
    const ledger = ledgerFor(env);
    const pic = join(env.root, 'dot.png');
    const other = join(env.root, 'other.png');
    const keep = join(env.root, 'keep.txt');
    writeFileSync(pic, 'png');
    writeFileSync(other, 'png');
    writeFileSync(keep, 'keep');
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: ACCOUNTS.defaultIds.claude, asPicked: true });
    await env.sessions.send(claude.id, { text: 'build the button', images: [pic] });
    const claudeProvider = env.sessions.get(claude.id).providerSessionId!;
    const claudeMessages = env.sessions.messages(claude.id).messages.map((m) => m.id);

    const away = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: claude.id, profileId: ACCOUNTS.defaultIds.grok, kind: 'grok', asPicked: true });
    expect(away.resumed).toBe(false);
    expect(away.fallback).toBeNull();
    expect(away.pack.text).toContain('build the button');
    expect(away.pack.text).toContain(HANDOVER.copy.pictureSent('dot.png'));
    expect(away.pack.text).not.toContain(HANDOVER.copy.resumed);
    expect(away.pack.text).not.toContain(HANDOVER.copy.fresh);
    expect(away.pack.text).not.toContain(pic);
    expect(away.images).toEqual([pic]);
    expect(away.session.providerSessionId).toMatch(/^fake-/);
    expect(ForkPack.safeParse(away.pack).success).toBe(true);
    expect(env.sessions.get(claude.id).archived).toBe(false);

    ledger.linkFork(claude.id, away.session.id);
    await env.sessions.send(away.session.id, { text: `make it blue @${keep}`, images: [other] });
    const back = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: away.session.id, profileId: ACCOUNTS.defaultIds.claude, kind: 'claude', asPicked: true });
    expect(back.resumed).toBe(true);
    expect(back.fallback).toBeNull();
    expect(back.session.providerSessionId).toBe(claudeProvider);
    expect(back.pack.text).toContain(HANDOVER.copy.resumed);
    expect(back.pack.text).toContain('make it blue');
    expect(back.pack.text).toContain(HANDOVER.copy.pictureSent('other.png'));
    expect(back.pack.text).toContain(HANDOVER.copy.fileSent('keep.txt'));
    expect(back.pack.text).toContain(`@${keep}`);
    expect(back.pack.text).not.toContain('build the button');
    expect(back.pack.text).not.toContain(other);
    expect(back.pack.text).not.toContain(HANDOVER.copy.fresh);
    expect(back.images).toEqual([pic, other]); // ticket 1922: the carried picture travelled with that chat's first message
    const turnsAt = back.pack.text.indexOf(`## ${CHAT_FORK.copy.pack.turns}`);
    expect(back.pack.text.indexOf(HANDOVER.copy.pictureSent('other.png'))).toBeLessThan(turnsAt);
    const resumed = env.made.filter((d) => d.sessionId === back.session.id).at(-1)!;
    expect(resumed.resumedFrom).toEqual({ providerSessionId: claudeProvider, fork: false });

    expect(env.sessions.get(claude.id).providerSessionId).toBe(claudeProvider);
    expect(env.sessions.messages(claude.id).messages.map((m) => m.id)).toEqual(claudeMessages);
    expect(env.sessions.get(claude.id).archived).toBe(false);
    expect(env.sessions.get(away.session.id).archived).toBe(false);
    expect(readFileSync(keep, 'utf8')).toBe('keep');

    await env.sessions.send(back.session.id, { text: `${back.pack.text}\nkeep going`, images: back.images });
    const sent = resumed.calls.find((c) => c.method === 'send');
    expect(sent?.args[0]).toMatchObject({ imagePaths: [pic, other] });

    await env.sessions.archive(claude.id);
    await env.sessions.archive(away.session.id);
    expect(env.sessions.get(claude.id).archived).toBe(true);
    expect(env.sessions.get(claude.id).providerSessionId).toBe(claudeProvider);
    expect(env.sessions.messages(claude.id).messages.map((m) => m.id)).toEqual(claudeMessages);
    expect(env.sessions.messages(away.session.id).messages.some((m) => m.parts.some((p) => p.type === 'text' && p.text.includes('make it blue')))).toBe(true);
    expect(readFileSync(keep, 'utf8')).toBe('keep');
    expect(existsSync(pic)).toBe(true);
    expect(existsSync(other)).toBe(true);
    expect(env.sessions.get(back.session.id).archived).toBe(false);
  });

  it('says so in plain words and starts fresh when the earlier session cannot be resumed', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true, configure: (d) => { d.failResume = new Error('no'); } });
    const ledger = ledgerFor(env);
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: ACCOUNTS.defaultIds.claude, asPicked: true });
    await env.sessions.send(claude.id, { text: 'build the button' });
    const claudeProvider = env.sessions.get(claude.id).providerSessionId!;
    const claudeMessages = env.sessions.messages(claude.id).messages.map((m) => m.id);
    const away = await env.sessions.create({ projectId: env.projectId, kind: 'grok', profileId: ACCOUNTS.defaultIds.grok, asPicked: true, continueFrom: claude.id });
    ledger.linkFork(claude.id, away.id);
    await env.sessions.send(away.id, { text: 'make it blue' });
    const back = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: away.id, profileId: ACCOUNTS.defaultIds.claude, kind: 'claude', asPicked: true });
    expect(back.resumed).toBe(false);
    expect(back.fallback).toBe(HANDOVER.copy.fresh);
    expect(back.pack.text).toContain(HANDOVER.copy.fresh);
    expect(back.pack.text).toContain('build the button');
    expect(back.pack.text).toContain('make it blue');
    expect(back.pack.text).not.toContain(HANDOVER.copy.resumed);
    expect(back.session.providerSessionId).toBe(`fake-${back.session.id}`);
    expect(back.session.providerSessionId).not.toBe(claudeProvider);
    const note = env.sessions.messages(back.session.id).messages.find((m) => m.id === `handover-${back.session.id}`);
    expect(note?.parts).toEqual([{ type: 'notice', kind: 'info', title: HANDOVER.copy.fresh }]);
    expect(env.sessions.get(claude.id).providerSessionId).toBe(claudeProvider);
    expect(env.sessions.messages(claude.id).messages.map((m) => m.id)).toEqual(claudeMessages);
    expect(env.sessions.get(claude.id).archived).toBe(false);
  });

  it('does not switch when a new session cannot be started either', async () => {
    let sabotage = false;
    env = makeSessionEnv({
      autoReply: true, grok: true,
      configure: (d) => { if (sabotage) { d.failResume = new Error('gone'); d.failStart = new Error('no start'); } },
    });
    const ledger = ledgerFor(env);
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: ACCOUNTS.defaultIds.claude, asPicked: true });
    await env.sessions.send(claude.id, { text: 'build the button' });
    const away = await env.sessions.create({ projectId: env.projectId, kind: 'grok', profileId: ACCOUNTS.defaultIds.grok, asPicked: true, continueFrom: claude.id });
    ledger.linkFork(claude.id, away.id);
    await env.sessions.send(away.id, { text: 'make it blue' });
    const before = env.sessions.messages(claude.id).messages.map((m) => m.id);
    sabotage = true;
    await expect(runHandover({ sessions: env.sessions, ledger }, { fromChatId: away.id, profileId: ACCOUNTS.defaultIds.claude, kind: 'claude', asPicked: true })).rejects.toThrow(/Start failed: no start/);
    expect(env.sessions.get(claude.id).archived).toBe(false);
    expect(env.sessions.messages(claude.id).messages.map((m) => m.id)).toEqual(before);
    expect(env.sessions.get(away.id).archived).toBe(false);
  });
});
