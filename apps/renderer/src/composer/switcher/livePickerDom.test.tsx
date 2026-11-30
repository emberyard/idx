import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_SWITCHER } from '#config';
import type { AccountUsage, Message, ModelInfo } from '../../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { useAccountMeta } from '../../accounts/meta';
import { LimitReached } from '../../accounts/LimitReached';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';
// The page functions the live suites pass to the real app (claude-accounts-check, account-ui-check, draft-check and others).
import { accountRow, agentMark, closeTray, pickInTray, showAgent, trayGroups } from '../../../../../scripts/live/picker-dom.mjs';

/**
 * Ticket 1385: the live suites read the compact picker (#1335) through scripts/live/picker-dom.mjs. This runs those same functions on the
 * real picker, so a markup change that would break a live run fails here first.
 */

const C = MODEL_SWITCHER.copy;
const HOUR = 3_600_000;
const studio = makeProfile({ id: 'studio', label: 'Studio', kind: 'claude-default' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gem Key', provider: 'gemini', kind: 'gemini-default' });
const usage = (accountId: string, percent: number): AccountUsage => ({ accountId, windows: [{ id: 'five_hour', percent, resetsAt: Date.now() + 2 * HOUR }], updatedAt: 1 });
const limitNotice = makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', limitStatus: 'rejected', tone: 'error' } as never] });
const user1 = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] });
const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
const gemModels: ModelInfo[] = [{ value: 'gemini-3-pro', displayName: 'Gemini 3 Pro', description: '' } as ModelInfo];

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

function render(withBar: boolean, messages: Message[] = [user1, limitNotice]) {
  // Studio's last reading still says 61% left; the chat's own notice says its limit is reached. Work has 80% left.
  useAccountMeta.setState({ usage: { studio: usage('studio', 39), work: usage('work', 20) } });
  const state = {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [studio, work, gem],
    activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'studio', permissionMode: 'bypass' }) },
    messages: { s1: messages },
  } as never;
  const client = createFakeHost({ 'account.models': (p: { id?: string; accountId?: string }) => ({ models: (p.accountId ?? p.id) === 'gem' ? gemModels : models, source: 'cli' }), 'session.models': () => models } as never);
  return renderWithIdx(withBar ? <><LimitReached sessionId="s1" /><Composer /></> : <Composer />, { client, state });
}

describe('live picker reads (scripts/live/picker-dom.mjs) on the real compact picker', () => {
  it('ticket 1402: the Claude mark shows ONE model list (Studio, in use) under an account row with each account\'s own limit; the mark has the limit dot', async () => {
    const { user } = render(false);
    await openModelTray(user);
    expect(agentMark('claude')).toMatchObject({ pressed: false, limit: 'limited' });
    act(() => { expect(showAgent('claude')).toBe(true); });
    expect(agentMark('claude')?.pressed).toBe(true);
    const row = accountRow();
    const st = row.find((a) => a.id === 'studio');
    const wk = row.find((a) => a.id === 'work');
    expect(st).toMatchObject({ limit: C.short.limited, hot: true, pressed: true, inUse: true });
    expect(st?.limit).not.toMatch(/61%/);
    expect(wk).toMatchObject({ limit: '80% left', pressed: false, inUse: false });
    expect(row.some((a) => a.id === 'gem')).toBe(false);
    // One list: every model row is Studio's; none repeats for Work.
    const groups = trayGroups(C.current);
    expect([...new Set(groups.flatMap((g) => g.accounts))]).toEqual(['studio']);
    expect(groups.some((g) => g.inUse)).toBe(true);
  });

  it('Switch agent opens with Work as the first heading, its first row highlighted; picking a Work row asks the account-move warning', async () => {
    const { user } = render(true);
    await user.click(screen.getByTestId('limit-handoff'));
    await screen.findByRole('dialog', { name: C.label });
    const first = trayGroups(C.current)[0];
    expect(first?.label).toContain('Claude · Work · 80% left');
    expect(first?.accounts).toEqual(['work']);
    expect(first?.firstSelected).toBe(true);
    act(() => { expect(pickInTray(null, { id: 'work', agent: 'claude' })).toBe(true); });
    expect(await screen.findByTestId('switch-warning')).toBeInTheDocument();
  });

  it('a pick by agent name narrows by its mark on the first poll and picks that agent\'s first row on the next', async () => {
    const { user } = render(false, [user1]);
    await openModelTray(user);
    act(() => { expect(pickInTray('^Gemini$')).toBe(false); });
    expect(agentMark('gemini')?.pressed).toBe(true);
    let picked = false;
    act(() => { picked = pickInTray('^Gemini$'); });
    expect(picked).toBe(true);
  });

  it('a pick by account with no row on screen narrows to its agent, then picks that account\'s row', async () => {
    const { user } = render(false, [user1]);
    await openModelTray(user);
    act(() => { expect(pickInTray(null, { id: 'gem', agent: 'gemini' })).toBe(false); });
    await screen.findByRole('option', { name: /Gemini 3 Pro/ });
    let picked = false;
    act(() => { picked = pickInTray(null, { id: 'gem', agent: 'gemini' }); });
    expect(picked).toBe(true);
  });

  it('ticket 1388: a pick keeps the menu open and pickInTray closes it with Esc, as the live suites expect', async () => {
    const { user } = render(false, [user1]);
    await openModelTray(user);
    expect(closeTray()).toBe(true); // the helper itself: Esc on the tray
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: C.label })).toBeNull());
    expect(closeTray()).toBe(false); // nothing left to close
    await openModelTray(user);
    act(() => { expect(pickInTray('^Opus$')).toBe(true); });
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: C.label })).toBeNull());
  });
});
