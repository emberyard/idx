import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { useAccountMeta } from '../../accounts/meta';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';

/** ticket 1562: what is left on this chat's account and the time to its reset ("39% · 2d 5h"). Ticket 1707 moved it from the model chip to the figures in the folder row. */

const H = 3_600_000;
const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
const client = () => createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never);
const chat = (profiles: unknown[], profileId: string) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles,
  activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId, kind: 'claude' } as never) },
}) as never;
const waitForFigure = async (): Promise<HTMLElement> => { let el: HTMLElement | null = null; await vi.waitFor(() => { el = document.querySelector('[data-figure="plan"]'); expect(el).not.toBeNull(); }); return el!; };
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

describe('message box: what is left on this chat\'s account', () => {
  it('shows "Week 39% left · resets <day> <time>" beside the model name', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 61, resetsAt: now + 53 * H + 30_000, at: now }] } } } as never));
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const chip = await screen.findByRole('button', { name: /^Model: Opus/ });
    expect(chip.textContent).not.toMatch(/%/); // ticket 1707: no usage text on a picker word
    const limit = await waitForFigure();
    expect(limit).toHaveTextContent(/^Week 39% left · resets .+ \d\d:\d\d$/);
    expect(limit).toHaveAttribute('data-tone', 'calm');
  });
  it('turns amber only when the account is low', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { work: { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 90, resetsAt: now + 5 * H, at: now }] } } } as never));
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    const limit = await waitForFigure();
    expect(limit).toHaveTextContent(/^Week 10% left · resets .+ \d\d:\d\d$/);
    expect(limit).toHaveAttribute('data-tone', 'near');
    expect(limit.className).toContain('text-attn-text');
  });
  it('is left out when the account reports nothing (never 0)', async () => {
    renderWithIdx(<Composer />, { client: client(), state: chat([work], 'work') });
    await screen.findByRole('button', { name: /^Model: Opus/ });
    const limit = await waitForFigure();
    expect(limit).not.toHaveAttribute('data-known');
    expect(limit.textContent).not.toMatch(/0%/);
  });
});
