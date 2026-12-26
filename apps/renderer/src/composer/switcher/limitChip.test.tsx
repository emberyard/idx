import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { useAccountMeta } from '../../accounts/meta';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';
import { findModelWord } from '../../test/modelTray';

/** ticket 1562, IDX-2057: what is left on this chat's account is said by the account control beside the model; the model word carries no figure. */

const H = 3_600_000;
const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
const client = () => createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never);
const chat = (profiles: unknown[], profileId: string) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles,
  activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId, kind: 'claude' } as never) },
}) as never;
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

const account = () => document.querySelector<HTMLElement>('[data-account-chip]')!;

describe('message box: what is left on this chat\'s account', () => {
  it('the account control says what is left; the model word carries no figure', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 61, resetsAt: now + 53 * H + 30_000, at: now }] } } } as never));
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const word = await findModelWord('Opus');
    expect(word.textContent).not.toMatch(/%/);
    expect(account().textContent).toBe('39% left');
    expect(account().hasAttribute('data-low')).toBe(false);
  });
  it('the account control turns amber only when the account is low; the model word does not', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 90, resetsAt: now + 5 * H, at: now }] } } } as never));
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const word = await findModelWord('Opus');
    await vi.waitFor(() => expect(account().hasAttribute('data-low')).toBe(true));
    expect(account().querySelector('[data-account-figure]')!.className).toContain('text-attn-text');
    expect(account().getAttribute('aria-label')).toMatch(/10% left/);
    expect(word.innerHTML).not.toContain('text-attn-text');
  });
  it('nothing reported is said in words (never 0)', async () => {
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    await findModelWord('Opus');
    expect(account().textContent).toBe('Limit not reported');
  });
});
