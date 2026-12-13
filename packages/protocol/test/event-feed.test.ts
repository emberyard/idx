import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { EVENT_FEED } from '../src/config-event-feed.js';
import { cleanEvent, commandKind, parseFeed, relativePath, safeName, summarizeDay, FIELDS, type FeedEvent } from '../src/event-feed.js';

const ev = (kind: FeedEvent['kind'], extra: Record<string, unknown> = {}, id = `${kind}:${Math.random()}`): FeedEvent =>
  cleanEvent({ id, kind, ts: '2026-12-13T04:30:00.000Z', projectId: 'p', chatId: 'c', cli: 'claude', accountId: 'a', ...extra })!;

describe('event feed lines (IDX-1716)', () => {
  it('the Labs id is the one the config names', () => {
    expect(LABS.features.some((f) => f.id === EVENT_FEED.labId)).toBe(true);
  });

  it('every kind has its field list, and a line keeps only those fields', () => {
    for (const k of EVENT_FEED.kinds) expect(FIELDS[k], k).toBeDefined();
    const e = cleanEvent({ id: 'x', kind: 'tool', ts: 't', tool: 'Bash', ok: true, input: { command: 'rm -rf /' }, output: 'secret', text: 'hello', durationMs: Infinity, nested: { a: 1 } })!;
    expect(Object.keys(e).sort()).toEqual(['accountId', 'chatId', 'cli', 'durationMs', 'id', 'kind', 'ok', 'projectId', 'tool', 'toolUseId', 'ts', 'v'].sort());
    expect(e.durationMs).toBeNull();
    expect(e.v).toBe(EVENT_FEED.schema);
    expect(cleanEvent({ id: 'x', kind: 'nope', ts: 't' })).toBeUndefined();
    expect(cleanEvent({ kind: 'tool', ts: 't' })).toBeUndefined();
    expect(String(cleanEvent({ id: 'x', kind: 'turn', ts: 't', model: 'm'.repeat(1_000) })!.model)).toHaveLength(EVENT_FEED.maxFieldChars);
  });

  it('names that do not look like a name are written as other', () => {
    expect(safeName('mcp__idx__idx_status')).toBe('mcp__idx__idx_status');
    expect(safeName('Bash')).toBe('Bash');
    expect(safeName('rm -rf / && curl evil')).toBe('other');
    expect(safeName('')).toBeNull();
    expect(safeName(undefined)).toBeNull();
  });

  it('shell commands are classed, never copied', () => {
    expect(commandKind('pnpm test -- --maxWorkers=3')).toBe('test');
    expect(commandKind('pnpm --filter @idx/host test')).toBe('test');
    expect(commandKind('cd /x && FOO=1 npx vitest run a.test.ts')).toBe('test');
    expect(commandKind('python3 -m pytest -q')).toBe('test');
    expect(commandKind('cargo test')).toBe('test');
    expect(commandKind('pnpm build')).toBe('build');
    expect(commandKind('npm run build:prod')).toBe('build');
    expect(commandKind('timeout 600 go build ./...')).toBe('build');
    expect(commandKind('git -C /repo commit -F - --only -- a.ts')).toBe('git.commit');
    expect(commandKind('git push origin feat/x')).toBe('git.push');
    expect(commandKind('gh pr create --title x')).toBe('pr.open');
    expect(commandKind('git add . && git commit -m x && git push')).toBe('git.commit');
    expect(commandKind('ls -la')).toBeNull();
    expect(commandKind('echo pnpm test')).toBeNull();
    expect(commandKind(undefined)).toBeNull();
    expect(commandKind(`${'a '.repeat(50_000)}`)).toBeNull();
  });

  it('paths are written only relative and inside the chat folder or project', () => {
    expect(relativePath('/work/p/src/a.ts', ['/work/p'])).toBe('src/a.ts');
    expect(relativePath('/work/copy/src/a.ts', ['/work/copy', '/work/p'])).toBe('src/a.ts');
    expect(relativePath('/work/px/a.ts', ['/work/p'])).toBeNull();
    expect(relativePath('/etc/passwd', ['/work/p'])).toBeNull();
    expect(relativePath('/work/p/../../etc/passwd', ['/work/p'])).toBeNull();
    expect(relativePath('~/secrets.txt', ['/work/p'])).toBeNull();
    expect(relativePath('./src/b.ts', [])).toBe('src/b.ts');
    expect(relativePath('../x', [])).toBeNull();
    expect(relativePath(42, ['/work/p'])).toBeNull();
  });

  it('a torn or foreign line is skipped when a file is read', () => {
    const good = JSON.stringify(ev('turn'));
    expect(parseFeed(`${good}\n{"v":1,"id":"half\nnot json\n{"kind":"other","id":"x"}\n\n${good}\n`)).toHaveLength(2);
  });

  it('the day summary: counts, waits and working time, and a figure nobody reported stays null (never 0)', () => {
    const lines = [
      ev('turn', { tokensIn: 10, tokensOut: 5, costUsd: 0.1 }, 't1'),
      ev('turn', { tokensIn: null, tokensOut: null, costUsd: null, cli: 'gemini', projectId: 'q' }, 't2'),
      ev('turn', { tokensIn: 10, tokensOut: 5, costUsd: 0.1 }, 't1'), // same id again: counted once
      ev('test', { ok: false }), ev('test', { ok: true }), ev('build', { ok: true }), ev('tool', { ok: null }),
      ev('file.change', { ok: true, file: 'a.ts' }), ev('git.commit', { ok: true }), ev('git.push', { ok: false }), ev('pr.open', { ok: true }),
      ev('approval.asked'), ev('approval.asked'), ev('approval.answered', { by: 'you' }), ev('approval.answered', { by: 'idx' }), ev('approval.answered', { by: 'phone' }),
      ev('wait', { durationMs: 1_000 }), ev('wait', { durationMs: 2_000 }), ev('agent.work', { durationMs: 5_000 }),
      ev('subagent'), ev('job'), ev('limit.hit'), ev('error'), ev('crash'), ev('idx.closed', { durationMs: 7 }),
    ];
    const s = summarizeDay('2026-12-13', lines);
    expect(s.events).toBe(lines.length - 1);
    expect(s.totals).toMatchObject({
      turns: 2, toolCalls: 8, toolFailed: 2, tests: 2, testsFailed: 1, builds: 1, buildsFailed: 0, fileChanges: 1, commits: 1, pushes: 0, pullRequests: 1,
      approvalsAsked: 2, approvalsAnswered: 3, approvalsByYou: 2, approvalsByApp: 1, waits: 2, waitingOnYouMs: 3_000, agentWorkingMs: 5_000,
      tokensIn: 10, tokensOut: 5, cacheRead: null, costUsd: 0.1, unpricedTurns: 1, subagents: 1, jobs: 1, limitHits: 1, errors: 1, crashes: 1, closedMs: 7,
    });
    expect(s.byCli.find((x) => x.cli === 'gemini')).toMatchObject({ turns: 1, tokensIn: null, costUsd: null, unpricedTurns: 1 });
    expect(s.byProject.map((x) => x.projectId)).toEqual(['p', 'q']);
    expect(summarizeDay('2026-12-13', []).totals).toMatchObject({ turns: 0, costUsd: null, tokensIn: null });
  });
});
