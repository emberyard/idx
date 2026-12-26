import { screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../../accounts/meta';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { useSwitcher } from '../switcher/ModelSwitcher';

/** ticket 1804: composer polish. Toolbar words, the model box height and marks, wrapping hints, quiet figures, one selection mark. */

const MODELS_9: ModelInfo[] = Array.from({ length: 9 }, (_, i) => ({ value: `m${i}`, displayName: `Model ${i}`, description: '' }) as ModelInfo);
const personal = makeProfile({ id: 'personal', label: 'Personal' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const host = () => createFakeHost({ 'account.models': () => ({ models: MODELS_9, source: 'cli' }), 'session.models': () => MODELS_9 } as never);
const draft = (profileId: string) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: [personal, work, gem], activeSessionByProject: { p1: null },
  draft: { model: null, mode: 'ask', profileId },
}) as never;
beforeEach(() => {
  usePrefs.setState(sanitizePrefs({}));
  act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); });
});

describe('ticket 1804, 1953: the one model list', () => {
  it('IDX-2057: one press on the model word opens it: every agent in the left column, effort at its foot, the account outside it', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('personal') });
    await user.click(await screen.findByRole('button', { name: /^Agent, account, model and effort: / }));
    await waitFor(() => expect(document.querySelector('[data-model-tray] [data-tray-foot] [data-effort-picker]')).not.toBeNull());
    expect(document.querySelector('[data-model-tray] [data-account-row]')).toBeNull();
    expect(Array.from(document.querySelectorAll('[data-model-tray] [data-agent-option]')).map((b) => b.getAttribute('data-agent-option'))).toEqual(['fav', 'claude', 'gemini']);
    expect(document.querySelector('[data-account-chip]')).not.toBeNull();
  });

  it('the model box is as tall as its rows until "All N models" is opened, and the agent mark sits once on the heading', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('personal') });
    await user.click(await screen.findByRole('button', { name: /^Agent, account, model and effort: / }));
    const tray = await screen.findByRole('dialog', { name: 'Model' }).catch(() => screen.findByRole('dialog', { name: /model/i }));
    const box = tray.querySelector('[data-model-tray]') as HTMLElement;
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    expect(box.style.height).toBe(''); // content height up to the cap, never the whole room
    expect(box.style.maxHeight).not.toBe('');
    const heading = tray.querySelector('[role="group"][aria-label]') as HTMLElement;
    expect(heading.querySelector('svg, [data-cli-mark]')).not.toBeNull();
    for (const o of within(tray).getAllByRole('option')) expect(o.querySelector('[data-agent-mark], [data-cli-mark]')).toBeNull();
    await user.click(within(tray).getAllByRole('button', { name: /^All .* models$/ })[0]!);
    await waitFor(() => expect((tray.querySelector('[data-model-tray]') as HTMLElement).style.height).not.toBe(''));
  });
});
