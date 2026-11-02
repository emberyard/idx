import { describe, expect, it } from 'vitest';
import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import type { LabState } from '@idx/protocol/config';
import type { Project } from '@idx/protocol/schemas';
import type { Run, RunResult } from '../src/claude/cli-service.js';
import { BgAgentsService } from '../src/bgagents/bg-agents-service.js';

const P = (id: string, path: string) => ({ id, path } as Project);
const list = (agents: unknown[]): RunResult => ({ code: 0, stdout: JSON.stringify(agents), timedOut: false });

function make(opts: { state?: LabState; projects?: string[]; initial: unknown[]; afterStop?: unknown[]; stopCode?: number; claude?: boolean }) {
  const calls: string[][] = [];
  let stopped = false;
  const run: Run = async (_f, args) => {
    calls.push([...args]);
    if (args[0] === BG_AGENTS.cli.stopArgs('x')[0]) { stopped = true; return { code: opts.stopCode ?? 0, stdout: '', timedOut: false }; }
    return list(stopped && opts.afterStop ? opts.afterStop : opts.initial);
  };
  const labs = {
    state: () => opts.state ?? 'on',
    allows: (_id: string, ctx: { projectId?: string | null }) => (opts.state ?? 'on') === 'on' || (typeof ctx.projectId === 'string' && (opts.projects ?? []).includes(ctx.projectId)),
  };
  const claudePath = opts.claude === false ? () => Promise.reject(new Error('none')) : () => Promise.resolve('/bin/claude');
  return { svc: new BgAgentsService({ labs, claudePath, run, projects: { list: () => [P('p1', '/w/app'), P('p2', '/w/other')] }, now: () => 5, log: () => undefined }), calls };
}
const A = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, status: 'running', cwd: '/w/app', ...over });

describe('IDX-236 BgAgentsService', () => {
  it('Off runs nothing at all', async () => {
    const { svc, calls } = make({ state: 'off', initial: [A('a')] });
    expect((await svc.list()).enabled).toBe(false);
    expect((await svc.stop('a')).state).toBe('off');
    expect(calls).toEqual([]);
  });
  it('lists with the project matched by folder; a missing claude and unreadable output are said, not an empty list', async () => {
    const r = await make({ initial: [A('a'), A('b', { cwd: '/elsewhere' })] }).svc.list();
    expect(r).toMatchObject({ state: 'ok', claudePath: '/bin/claude', readAt: 5 });
    expect(r.agents.map((a) => [a.id, a.projectId])).toEqual([['a', 'p1'], ['b', null]]);
    expect((await make({ initial: [], claude: false }).svc.list()).state).toBe('no-cli');
    const bad = new BgAgentsService({ labs: { state: () => 'on', allows: () => true }, claudePath: async () => '/c', run: async () => ({ code: 0, stdout: 'garbage', timedOut: false }), projects: { list: () => [] }, now: () => 1 });
    expect(await bad.list()).toMatchObject({ state: 'unreadable', agents: [] });
  });
  it('Limited to projects shows only the chosen project\'s agents', async () => {
    const r = await make({ state: 'limited', projects: ['p1'], initial: [A('a'), A('b', { cwd: '/w/other' }), A('c', { cwd: '/nowhere' })] }).svc.list();
    expect(r.agents.map((a) => a.id)).toEqual(['a']);
  });
  it('stop: re-reads, runs the CLI stop with the id as one argument, and reports from a fresh listing', async () => {
    const { svc, calls } = make({ initial: [A('x')], afterStop: [A('x', { status: 'stopped' })] });
    const r = await svc.stop('x');
    expect(r.stopped).toBe('stopped');
    expect(calls.map((c) => c.join(' '))).toEqual(['agents --json', 'stop x', 'agents --json']);
  });
  it('stop that the CLI does not honour says failed; a stale, finished or unsafe id stops nothing', async () => {
    expect((await make({ initial: [A('x')] }).svc.stop('x')).stopped).toBe('failed');
    expect((await make({ initial: [A('x')], stopCode: 1, afterStop: [] }).svc.stop('x')).stopped).toBe('failed');
    for (const id of ['gone', '--all', 'x; rm -rf /']) {
      const { svc, calls } = make({ initial: [A('x')] });
      expect((await svc.stop(id)).stopped).toBe('not-listed');
      expect(calls.some((c) => c[0] === 'stop')).toBe(false);
    }
    const { svc, calls } = make({ initial: [A('x', { status: 'done' })] });
    expect((await svc.stop('x')).stopped).toBe('not-listed');
    expect(calls.some((c) => c[0] === 'stop')).toBe(false);
  });
  it('peek runs claude logs for a listed id and keeps the last lines; Off, a bad id and a failed logs run do not pretend', async () => {
    const calls: string[][] = [];
    const run: Run = async (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'logs') return { code: 0, stdout: 'one\ntwo\nthree\n', timedOut: false };
      return list([A('x')]);
    };
    const svc = new BgAgentsService({ labs: { state: () => 'on', allows: () => true }, claudePath: async () => '/bin/claude', run, projects: { list: () => [P('p1', '/w/app')] }, now: () => 1 });
    const ok = await svc.peek('x');
    expect(ok).toMatchObject({ state: 'ok', lines: ['one', 'two', 'three'], truncated: false });
    expect(calls.map((c) => c.join(' '))).toEqual(['agents --json', 'logs x']);
    const off = make({ state: 'off', initial: [A('x')] });
    expect((await off.svc.peek('x')).state).toBe('off');
    expect(off.calls).toEqual([]);
    const bad = make({ initial: [A('x')] });
    expect((await bad.svc.peek('--all')).state).toBe('not-listed');
    expect(bad.calls.some((c) => c[0] === 'logs')).toBe(false);
    const fail = new BgAgentsService({
      labs: { state: () => 'on', allows: () => true }, claudePath: async () => '/c',
      run: async (_f, args) => (args[0] === 'logs' ? { code: 1, stdout: '', timedOut: false } : list([A('x')])),
      projects: { list: () => [] }, now: () => 1,
    });
    expect((await fail.peek('x')).state).toBe('unreadable');
  });
});
