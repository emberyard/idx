import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHIP_HOST } from '@idx/protocol/config-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeShipEnv, type ShipEnv } from '../../test/ship-env.js';

/** ticket 1934: a commit refuses only for what it takes, and a push opens a pull request for a branch the stored one does not cover. */
vi.setConfig({ testTimeout: 60_000 });

let e: ShipEnv;
afterEach(() => { e.cleanup(); });

const write = (rel: string, text: string): void => writeFileSync(join(e.fx.repo, rel), text);
const commit = async (subject: string, newBranch?: string): Promise<void> => {
  write('src/a.txt', `${subject}\n`);
  const plan = await e.git.commitPlan(e.sid);
  await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject, body: '', planToken: plan.token!, ...(newBranch ? { newBranch } : {}) });
};
const open = async (): Promise<number> => {
  const plan = await e.pr.plan(e.sid);
  return (await e.pr.create({ sessionId: e.sid, base: plan.base, title: 'ABC-1 change', body: plan.body, draft: false, planToken: plan.token! })).number;
};

describe('ticket 1934', () => {
  it('work elsewhere in the folder does not refuse the commit', async () => {
    e = await makeShipEnv();
    write('src/a.txt', 'mine\n');
    const plan = await e.git.commitPlan(e.sid);
    write('src/other.txt', 'another agent\n');
    await e.git.commit({ sessionId: e.sid, paths: ['src/a.txt'], subject: 's', body: '', newBranch: 'idx/one', planToken: plan.token! });
    expect(e.fx.git(['show', '--name-only', '--format=', 'HEAD']).trim()).toBe('src/a.txt');
  });

  it('the stored pull request takes a push only on its own branch', async () => {
    e = await makeShipEnv();
    await commit('ABC-1 one', 'feat/ABC-1-one');
    await open();
    await commit('ABC-1 more');
    expect((await e.pr.plan(e.sid)).openPr).toBeDefined();
    await commit('ABC-2 two', 'feat/ABC-2-two');
    expect((await e.pr.plan(e.sid)).openPr).toBeUndefined();
  });

  it('a sheet that said "Push to PR #n" opens nothing when that pull request has closed', async () => {
    e = await makeShipEnv();
    await commit('ABC-1 one', 'feat/ABC-1-one');
    await open();
    await commit('ABC-1 more');
    const plan = await e.pr.plan(e.sid);
    const state = JSON.parse(readFileSync(e.fx.statePath, 'utf8')) as { pr: Record<string, unknown> };
    e.fx.gh({ pr: { ...state.pr, state: 'MERGED' } });
    await expect(e.pr.create({ sessionId: e.sid, base: plan.base, title: plan.title, body: plan.body, draft: false, planToken: plan.token! })).rejects.toThrow(SHIP_HOST.copy.prGone);
  });
});
