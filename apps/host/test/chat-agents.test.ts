import { describe, expect, it } from 'vitest';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import type { ChatAgentProc } from '@idx/protocol/schemas';
import { ChatAgentsService } from '../src/chat-agents/chat-agents-service.js';

/*
 * IDX-1399: the host's scan of programs a chat started on its own. A fake process table (shape from real macOS `ps` output, fake chat
 * ids), fake cwds and status files: no real process, file or signal.
 */
const LEAD = 'f-lead-0001';
const HOST = process.pid;

interface Proc { pid: number; ppid: number; startedAt: number; args: string; chat?: string; secret?: string }

function harness(initial: Proc[]) {
  let now = 1_000_000_000;
  let procs = initial;
  const files = new Map<string, { text: string; mtimeMs: number }>();
  const killed: number[] = [];
  const cwds = new Map<number, string>();
  const sent: ChatAgentProc[][] = [];
  const etime = (ms: number): string => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const svc = new ChatAgentsService({
    now: () => now, log: () => undefined, home: '/Users/me', platform: 'darwin',
    knownChat: (id) => id === LEAD,
    exclude: () => new Set([HOST, 600]),
    changed: (items) => { sent.push(items); },
    ps: async () => ({
      plain: procs.map((p) => `${p.pid} ${p.ppid} ${etime(now - p.startedAt)} 0.0 ${p.args}`).join('\n'),
      withEnv: procs.map((p) => `${p.pid} ${p.args} HOME=/Users/me${p.chat ? ` IDX_CHAT_ID=${p.chat}` : ''}${p.secret ? ` ANTHROPIC_API_KEY=${p.secret}` : ''}`).join('\n'),
    }),
    cwds: async (pids) => new Map(pids.map((pid) => [pid, cwds.get(pid) ?? `/Users/me/lanes/p${pid}`])),
    readStatus: (path) => files.get(path) ?? null,
    kill: (pid) => { killed.push(pid); },
    setInterval: () => 1, clearInterval: () => undefined,
  });
  return {
    svc, killed, sent, files, cwds,
    at: (ms: number) => { now = ms; }, get now() { return now; },
    set: (p: Proc[]) => { procs = p; },
  };
}

const T0 = 1_000_000_000 - 30 * 60_000;
const lane: Proc = { pid: 700, ppid: 1, startedAt: T0, args: '/Users/me/.local/bin/claude -p Security audit of the host --model opus', chat: LEAD, secret: 'sk-live-xyz' };
const cli: Proc = { pid: 600, ppid: HOST, startedAt: T0, args: 'claude --output-format stream-json', chat: LEAD };
const tool: Proc = { pid: 601, ppid: 600, startedAt: T0, args: 'node tool.js', chat: LEAD };
const stranger: Proc = { pid: 800, ppid: 1, startedAt: T0, args: 'claude -p someone else', chat: 'other-app-chat' };

describe('IDX-1399 ChatAgentsService', () => {
  it('lists a detached agent of a known chat with its status line, never the chat CLI, its child or another app\'s chat, and leaks no env', async () => {
    const h = harness([cli, tool, lane, stranger]);
    h.files.set('/Users/me/lanes/p700/STATUS.log', { text: '09:00 start\n09:20 found 3 issues\n', mtimeMs: h.now - 60_000 });
    const items = await h.svc.list();
    expect(items.map((i) => i.pid)).toEqual([700]);
    expect(items[0]).toMatchObject({ sessionId: LEAD, kind: 'agent', cli: 'claude', model: 'opus', alive: true, folder: '~/lanes/p700', statusLine: '09:20 found 3 issues', statusPath: '/Users/me/lanes/p700/STATUS.log' });
    expect(items[0]!.name.startsWith('Security audit of the host')).toBe(true);
    expect(JSON.stringify(items)).not.toContain('sk-live-xyz');
    expect(JSON.stringify(items)).not.toContain('HOME=');
  });

  it('ticket 1505: an agent with no prompt in its command line is named by its CLI and folder ("Claude agent in p701"), never by the bare folder name', async () => {
    const h = harness([{ ...lane, pid: 701, args: 'claude --model opus' }]);
    const items = await h.svc.list();
    expect(items[0]!.name).toBe('Claude agent in p701');
  });

  it('IDX-1515: a job started in "/" or in the home folder is named by its command, never "/" or the home folder name', async () => {
    const h = harness([{ ...lane, pid: 702, args: 'python3 /Users/me/tools/pull2.py' }, { ...lane, pid: 703, args: 'sleep 300' }]);
    h.cwds.set(702, '/');
    h.cwds.set(703, '/Users/me');
    const items = await h.svc.list();
    const names = items.map((i) => i.name);
    expect(names).toContain('pull2.py in tools');
    expect(names).toContain('sleep 300');
    expect(names.some((n) => n === '/' || n === 'me' || n.trim() === '')).toBe(false);
  });

  it('a program that exits is kept as Ended, or Finished when its last status line is DONE; it drops off later', async () => {
    const h = harness([lane, { ...lane, pid: 710, args: 'node /Users/me/w.mjs' }]);
    await h.svc.list();
    h.files.set('/Users/me/lanes/p710/STATUS.log', { text: 'step 3\nDONE\n', mtimeMs: h.now });
    h.set([]);
    h.at(h.now + CHAT_AGENTS.pollMs);
    await h.svc.scan();
    const last = h.sent[h.sent.length - 1]!;
    expect(last.map((i) => [i.pid, i.alive, i.statusLine ?? null])).toEqual([[700, false, null], [710, false, 'DONE']]);
    h.at(h.now + CHAT_AGENTS.keepEndedMs + 1);
    await h.svc.scan();
    expect(h.sent[h.sent.length - 1]).toEqual([]);
  });

  it('Stop sends one SIGTERM to that pid only after a fresh scan shows the same program; a reused pid is never signalled', async () => {
    const h = harness([lane]);
    await h.svc.list();
    expect(await h.svc.stop(LEAD, 700)).toBe(true);
    expect(h.killed).toEqual([700]);
    // Same pid, now another program started later (pid reuse): refused.
    h.set([{ ...lane, startedAt: h.now - 1_000 }]);
    expect(await h.svc.stop(LEAD, 700)).toBe(false);
    // Another chat's id, or a pid this chat never listed: refused.
    expect(await h.svc.stop('other-app-chat', 800)).toBe(false);
    expect(await h.svc.stop(LEAD, 601)).toBe(false);
    expect(h.killed).toEqual([700]);
  });

  it('IDX-1421: Open log reads only the STATUS.log the scan found for that chat and pid, redacted; anything else reads nothing', async () => {
    const h = harness([lane, stranger]);
    h.files.set('/Users/me/lanes/p700/STATUS.log', { text: '09:00 start in /Users/me/lanes/p700\n09:10 token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n09:20 found 3 issues\n', mtimeMs: h.now });
    await h.svc.list();
    const r = h.svc.readLog(LEAD, 700);
    expect(r).toMatchObject({ found: true, cut: false });
    expect(r.text).toContain('09:00 start in ~/lanes/p700');
    expect(r.text).toContain('09:20 found 3 issues');
    expect(r.text).not.toContain('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    expect(r.text).not.toContain('/Users/me');
    // A key printed over several lines is hidden as a whole, not only its first line.
    h.files.set('/Users/me/lanes/p700/STATUS.log', { text: 'before\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----\nafter\n', mtimeMs: h.now });
    const k = h.svc.readLog(LEAD, 700).text;
    expect(k).not.toContain('MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7');
    expect(k).toContain('after');
    // Another chat's program, a pid never listed, a program with no STATUS.log: nothing read.
    expect(h.svc.readLog('other-app-chat', 800).found).toBe(false);
    expect(h.svc.readLog(LEAD, 601).found).toBe(false);
    expect(h.svc.readLog(LEAD, 999).found).toBe(false);
  });

  it('a process list that cannot be read keeps the last answer', async () => {
    const h = harness([lane]);
    await h.svc.list();
    const n = h.sent.length;
    (h.svc as unknown as { d: { ps: () => Promise<null> } }).d.ps = async () => null;
    await h.svc.scan();
    expect(h.sent.length).toBe(n);
    expect((await h.svc.list()).map((i) => i.alive)).toEqual([true]);
  });

  it('does nothing off macOS', async () => {
    const svc = new ChatAgentsService({ now: () => 0, log: () => undefined, platform: 'linux', knownChat: () => true, exclude: () => new Set(), changed: () => undefined, ps: async () => { throw new Error('must not run'); } });
    expect(await svc.list()).toEqual([]);
  });
});
