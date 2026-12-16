import { screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { useAccountMeta } from '../../accounts/meta';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { useSwitcher } from '../switcher/ModelSwitcher';
import { StripFigures } from './Figures';
import { usePickers } from './pickerState';

/** ticket 1804: composer polish. Toolbar words, the model box height and marks, wrapping hints, quiet figures, one selection mark. */

const K = COMPOSER_PICKERS.copy;
const MODELS_9: ModelInfo[] = Array.from({ length: 9 }, (_, i) => ({ value: `m${i}`, displayName: `Model ${i}`, description: '' }) as ModelInfo);
const personal = makeProfile({ id: 'personal', label: 'Personal' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const host = () => createFakeHost({ 'account.models': () => ({ models: MODELS_9, source: 'cli' }), 'session.models': () => MODELS_9 } as never);
const draft = (profileId: string) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: [personal, work, gem], activeSessionByProject: { p1: null },
  draft: { model: null, mode: 'ask', profileId },
}) as never;
const started = () => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: [personal, work, gem], activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'm1', profileId: 'personal', kind: 'claude' } as never) },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] })] },
}) as never;

beforeEach(() => {
  usePrefs.setState(sanitizePrefs({}));
  act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); usePickers.getState().close(); });
});

describe('ticket 1804: composer polish', () => {
  it('the effort word says what is default, so it never reads as the model', async () => {
    renderWithIdx(<Composer />, { client: host(), state: draft('personal') });
    const effort = await screen.findByRole('button', { name: /^Effort: / });
    expect(effort.querySelector('[data-picker-label]')).toHaveTextContent(K.effortDefaultWord);
  });

  it('the picker names the agent, never the word harness', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    await userOpen('Agent');
    const picker = await screen.findByRole('dialog', { name: K.harness });
    expect(picker.textContent ?? '').not.toMatch(/harness/i);
  });

  it('a started chat\'s agent note and the hand-off hints wrap: not one cut line', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    await userOpen('Agent');
    const note = within(await screen.findByRole('dialog', { name: K.harness })).getByText(K.keepsHarness);
    expect(note.className).not.toContain('type-caption'); // type-caption never wraps
    for (const id of ['hand-off-continue', 'hand-off-move']) {
      expect(screen.getByTestId(id).querySelector('[data-row-description]')).toHaveAttribute('data-variant', 'multi-line');
    }
  });

  it('a figure with no value waits (no bare "Context", "Plan", "Week" in the short form); the wide form says why', async () => {
    const wide = renderWithIdx(<StripFigures sessionId={null} short={false} />, { client: host(), state: draft('gem') });
    expect(wide.container.querySelectorAll('[data-figure]').length).toBeGreaterThan(0);
    wide.unmount();
    const short = renderWithIdx(<StripFigures sessionId={null} short />, { client: host(), state: draft('gem') });
    for (const f of Array.from(short.container.querySelectorAll('[data-figure]'))) expect(f).toHaveAttribute('data-known');
    expect(short.container.textContent).not.toMatch(/^(Context|Plan|Week)$/);
  });

  it('one selection mark: a check on the current account and the current agent, no radio dot', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    await userOpen('Account');
    const row = await screen.findByRole('radio', { name: /Personal/ });
    expect(row.closest('[data-kit="row"]')?.querySelector('[data-selection-mark]')).not.toBeNull();
    const other = screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'false');
    expect(other?.closest('[data-kit="row"]')?.querySelector('[data-selection-mark]')).toBeNull();
    for (const r of screen.getAllByRole('radio')) expect(r.closest('[data-kit="row"]')?.querySelector('.rounded-full.border')).toBeNull();
  });

  it('the model box is as tall as its rows until "All N models" is opened, and the agent mark sits once on the heading', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('personal') });
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    const tray = await screen.findByRole('dialog', { name: 'Model' }).catch(() => screen.findByRole('dialog', { name: /model/i }));
    const box = tray.querySelector('[data-model-tray]') as HTMLElement;
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    expect(box.style.height).toBe(''); // content height up to the cap, never the whole room
    expect(box.style.maxHeight).not.toBe('');
    const heading = tray.querySelector('[role="group"][aria-label]') as HTMLElement;
    expect(heading.querySelector('svg, [data-cli-mark]')).not.toBeNull();
    for (const o of within(tray).getAllByRole('option')) expect(o.querySelector('[data-agent-mark], [data-cli-mark]')).toBeNull();
    await user.click(within(tray).getByRole('button', { name: /^All .* models$/ }));
    await waitFor(() => expect((tray.querySelector('[data-model-tray]') as HTMLElement).style.height).not.toBe(''));
  });
});

async function userOpen(word: 'Agent' | 'Account') {
  const { default: userEvent } = await import('@testing-library/user-event');
  await userEvent.setup().click(await screen.findByRole('button', { name: new RegExp(`^${word}: `) }));
}
