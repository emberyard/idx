import { describe, expect, it } from 'vitest';
import { CONTEXT_INTEL, DAY_MS } from '@idx/protocol/config';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import type { ContextRecord, ForkLinks } from '@idx/protocol/schemas';
import { gitLogArgs } from '@idx/protocol/sync-check';
import { ContextIntelService } from '../src/sync/context-intel-service.js';

const NOW = Date.UTC(2026, 10, 1);
const P = '11111111-1111-4111-8111-111111111111';
const CHAT = '22222222-2222-4222-8222-222222222222';

const record = (): ContextRecord => ({
  scope: 'project', id: P, updatedAt: NOW - DAY_MS, entries: [
    { id: 'a', sessionId: CHAT, projectId: P, kind: 'link', text: 'Ticket IDX-9 stays open', source: { kind: 'user', id: 'you', ts: NOW - 2 * DAY_MS }, origin: 'user', pinned: false, writtenAt: NOW - 2 * DAY_MS },
    { id: 'b', sessionId: CHAT, projectId: P, kind: 'link', text: 'Pull request https://github.com/acme/app/pull/3', source: { kind: 'user', id: 'you', ts: NOW - DAY_MS }, origin: 'user', pinned: false, writtenAt: NOW - DAY_MS },
    { id: 'g', sessionId: CHAT, projectId: P, kind: 'goal', text: 'ignored', source: { kind: 'user', id: 'you', ts: NOW }, origin: 'user', pinned: false, writtenAt: NOW },
  ],
});

const forks = (): ForkLinks => ({ parent: { sessionId: '33333333-3333-4333-8333-333333333333', title: 'Hand-off for IDX-9', kind: 'grok', at: NOW - 3 * DAY_MS }, children: [] });

function service(allowed = true) {
  const asked: string[][] = [];
  const since = NOW - SYNC_CHECK.windowDays * DAY_MS;
  const s = new ContextIntelService({
    now: () => NOW,
    allowed: () => allowed,
    memory: { read: record },
    forks,
    projectPath: () => '/tmp/proj',
    loadedMemory: async () => [{ name: 'CLAUDE.md', path: '/tmp/proj/CLAUDE.md' }],
    statMtime: () => NOW - (CONTEXT_INTEL.staleDays + 2) * DAY_MS,
    runGit: async (_cwd, args) => {
      asked.push(args);
      if (args[0] !== 'log') throw new Error(`git shape rejected: ${args.join(' ')}`);
      if (args[1] !== 'HEAD') return null;
      const want = gitLogArgs('HEAD', since);
      if (args.join('\n') !== want.join('\n')) throw new Error(`git args rejected: ${args.join(' ')}`);
      const sec = Math.floor((NOW - DAY_MS) / 1000);
      return `\u001eabc1234\u001f${sec}\u001fIDX-9: the work shipped\nnotes.md\n`;
    },
  });
  return { s, asked };
}

describe('IDX-757 context layers service', () => {
  it('joins the two notes, the git subject and the hand-off, and never asks the network', async () => {
    const { s, asked } = service();
    const out = await s.list({ projectId: P, chatId: CHAT });
    expect(out.confluence).toBe('not-connected');
    expect(out.jira).toBe(CONTEXT_INTEL.copy.jira);
    expect(asked.every((a) => a[0] === 'log')).toBe(true);
    const git = out.rows.find((r) => r.source === 'git')!;
    const older = out.rows.find((r) => r.claim === 'Ticket IDX-9 stays open')!;
    expect(git.newest).toBe(true);
    expect(git.conflict && older.conflict).toBe(true);
    expect(git.at).toBe(NOW - DAY_MS);
    expect(out.rows.some((r) => r.claim.includes('pull/3'))).toBe(true);
    expect(out.rows.some((r) => r.source === 'handoff')).toBe(true);
    expect(out.rows.find((r) => r.source === 'file')!.stale).toBe(true);
    expect(out.rows.some((r) => r.claim === 'ignored')).toBe(false);
  });

  it('refuses while the switch is off and does not read git', async () => {
    const { s, asked } = service(false);
    await expect(s.list({ projectId: P, chatId: CHAT })).rejects.toThrow(CONTEXT_INTEL.copy.off);
    expect(asked).toEqual([]);
  });
});
