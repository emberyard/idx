import { describe, expect, it, vi } from 'vitest';
import type { NightlyInfo } from '@idx/protocol/config';
import { createInstallConsent } from '../quit-guard';
import { createNightlyUpdater } from './updater';

const build = { sha: 'a'.repeat(40), short: 'aaaaaaaaa', builtAt: '2026-12-21T01:00:00.000Z', protocolVersion: 1, prs: [], repo: '/r', previous: null };
const ref = { sha: 'b'.repeat(40), builtAt: '2026-12-21T02:00:00.000Z', prs: [] };
const base: NightlyInfo = { build, staged: null, previous: null, seed: null };

function setup(info: () => NightlyInfo, over: { started?: boolean; confirm?: boolean } = {}) {
  const consent = createInstallConsent();
  const d = {
    info, version: () => '0.1.0', startScript: vi.fn(() => over.started ?? true), confirm: vi.fn(async () => over.confirm ?? true),
    restart: vi.fn(), consent, changed: vi.fn(), log: vi.fn(),
  };
  return { d, consent, u: createNightlyUpdater(d) };
}

describe('ticket 1863: an older build running over newer files', () => {
  it('reads as ready with a restart to finish, never as up to date', () => {
    const { u } = setup(() => ({ ...base, swapped: ref }));
    expect(u.getStatus()).toMatchObject({ phase: 'ready', restartOnly: true });
  });
  it('the restart restarts the app; there is nothing for the script to swap', async () => {
    const { u, d } = setup(() => ({ ...base, swapped: ref }));
    await u.install({ confirmed: true });
    expect(d.restart).toHaveBeenCalledOnce();
    expect(d.startScript).not.toHaveBeenCalled();
  });
  it('a declined question restarts nothing', async () => {
    const { u, d } = setup(() => ({ ...base, swapped: ref }), { confirm: false });
    await u.install();
    expect(d.restart).not.toHaveBeenCalled();
  });
  it('the windows are told when the files change', () => {
    let info: NightlyInfo = base;
    const { u, d } = setup(() => info);
    u.poll();
    info = { ...base, swapped: ref };
    u.poll();
    expect(d.changed).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'ready', restartOnly: true }));
  });
});

describe('ticket 1863: a confirmed Restart to update is not asked again at quit', () => {
  const staged = () => ({ ...base, staged: ref });
  it('grants the consent when the update script starts', async () => {
    const { u, consent, d } = setup(staged);
    await u.install({ confirmed: true });
    expect(d.startScript).toHaveBeenCalledWith('apply');
    expect(consent.active()).toBe(true);
  });
  it('no consent when declined, or when the script cannot start', async () => {
    const declined = setup(staged, { confirm: false });
    await declined.u.install();
    expect(declined.consent.active()).toBe(false);
    const dead = setup(staged, { started: false });
    await dead.u.install({ confirmed: true });
    expect(dead.consent.active()).toBe(false);
  });
  it('an install the script then refuses drops the consent', async () => {
    let info: NightlyInfo = staged();
    const { u, consent } = setup(() => info);
    await u.install({ confirmed: true });
    info = { ...staged(), applyFailed: { sha: ref.sha, at: 5, why: 'did not close' } };
    u.poll();
    expect(consent.active()).toBe(false);
  });
});
