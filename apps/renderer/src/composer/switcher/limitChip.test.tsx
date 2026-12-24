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

/** ticket 1562: what is left on this chat's account. Ticket 1944 moved it to the context ring; the model word only turns amber when the account is low. */

const H = 3_600_000;
const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
const client = () => createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never);
const chat = (profiles: unknown[], profileId: string) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles,
  activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId, kind: 'claude' } as never) },
}) as never;
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

describe('message box: what is left on this chat\'s account', () => {
  it('the context ring holds what is left and when it resets; the model word carries no figure (ticket 1944)', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 61, resetsAt: now + 53 * H + 30_000, at: now }] } } } as never));
    const { user } = renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const word = await findModelWord('Opus');
    expect(word.textContent).not.toMatch(/%/);
    expect(word.querySelector('[data-limit-near]')).toBeNull();
    await user.click(screen.getByTestId('context-ring'));
    await vi.waitFor(() => expect(document.querySelector('[data-ring-limits]')).toHaveTextContent(/39%/));
  });
  it('the model word turns amber only when the account is low, and its description says why', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 90, resetsAt: now + 5 * H, at: now }] } } } as never));
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const word = await findModelWord('Opus');
    await vi.waitFor(() => expect(word.querySelector('[data-limit-near]')).not.toBeNull());
    expect(word.querySelector('[data-limit-near]')!.className).toContain('text-attn-text');
    expect(word.getAttribute('aria-description')).toMatch(/10%/);
  });
  it('nothing is said when the account reports nothing (never 0)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const word = await findModelWord('Opus');
    expect(word.querySelector('[data-limit-near]')).toBeNull();
    expect(word.getAttribute('aria-description') ?? '').not.toMatch(/%/);
    await user.click(screen.getByTestId('context-ring'));
    expect(document.querySelector('[data-ring-limits]')?.textContent ?? '').not.toMatch(/0%/);
  });
});
