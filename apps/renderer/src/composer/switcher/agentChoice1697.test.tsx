import { MODEL_SWITCHER } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { act } from '@testing-library/react';
import { switcherScope, useSwitcher } from './ModelSwitcher';
import { MODEL_WORD, openModelTray } from '../../test/modelTray';

/**
 * Ticket 1697 (owner, 12 Dec): the agent is a visible choice. The chip names the agent before the model; a new chat has an Agent switch at the
 * top of the picker; a started chat offers Continue in another agent, which opens a NEW draft on that agent with a brief in the box. Invented names.
 */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName = value): ModelInfo => ({ value, displayName } as ModelInfo);
const LISTS: Record<string, ModelInfo[]> = {
  personal: [m('opus', 'Fam A 5.5'), m('haiku', 'Fam H 5.5')],
  gm: [m('gemini-3-pro', 'Gemini 3 Pro'), m('gemini-3-flash', 'Gemini 3 Flash')],
  gk: [m('grok-5-fast', 'Grok 5 Fast'), m('grok-5-heavy', 'Grok 5 Heavy')],
};
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }),
  makeProfile({ id: 'gm', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'gk', label: 'Grok', provider: 'grok', kind: 'grok-default' }),
];
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': (p: { profileId?: string }) => LISTS[p.profileId ?? 'personal'] ?? LISTS.personal,
  'session.contextReview': () => ({ flags: [] }),
  'context.pack': () => ({ text: 'Hand-off from a Claude chat "Add farewell"', chars: 40, turns: 1, omittedTurns: 0 }),
} as never);
const draftState = () => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } }) as never;
const startedState = () => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles,
  activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'personal', title: 'Add farewell' }) },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] })] },
}) as never;

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('ticket 1697: the agent is a visible choice', () => {
  it('ticket 1953: the one model word names the agent before the model', async () => {
    renderWithIdx(<Composer />, { client: host(), state: draftState() });
    const chip = await screen.findByRole('button', { name: /^Agent, account, model and effort: Claude · / });
    expect(chip.querySelector('[data-picker-label]')).not.toBeNull();
  });

  it('ticket 1953: a new chat takes another agent by picking its model in the one list; the draft moves', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draftState() });
    const tray = await openModelTray(user);
    expect(within(tray).queryByTestId('agent-switch')).toBeNull();
    await user.click(await within(within(tray).getByRole('group', { name: 'Grok' })).findByRole('option', { name: /Grok 5 Fast/ }));
    await waitFor(() => expect(store.getState().draft.profileId).toBe('gk'));
    expect(store.getState().draft.model).toBe('grok-5-fast');
  });

  it('a started chat: Continue with another agent at the foot of the list opens the other agents; a model there opens a draft with the brief and sends nothing', async () => {
    const { user, store, client } = renderWithIdx(<Composer />, { client: host(), state: startedState() });
    const put: string[] = []; // the box takes the text at once, so it is read as it is put
    store.subscribe((st) => { if (st.composerPut) put.push(st.composerPut.text, ...(st.composerPut.pasted ?? [])); });
    const own = await openModelTray(user);
    expect(within(own).queryByTestId('agent-switch')).toBeNull();
    await user.click(within(own).getByTestId('hand-off-continue'));
    const tray = await screen.findByRole('dialog', { name: C.label });
    const sw = within(tray).getByTestId('agent-switch');
    expect(within(sw).getAllByRole('button').filter((b) => b.hasAttribute('data-agent-option')).map((b) => b.textContent)).toEqual(['Gemini', 'Grok']);
    await user.click(within(sw).getByTestId('agent-switch-grok'));
    await user.click(await within(tray).findByRole('option', { name: /Grok 5 Heavy/ }));
    await waitFor(() => expect(store.getState().draft.profileId).toBe('gk'));
    expect(store.getState().draft.model).toBe('grok-5-heavy');
    await waitFor(() => expect(put.join('')).toContain('Add farewell'));
    expect(store.getState().forkPending).toMatchObject({ parentId: 's1', projectId: 'p1' });
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'session.send')).toBe(false);
  });

  it('the chat action (header, sidebar row, command palette) opens the picker straight on the other agents', async () => {
    renderWithIdx(<Composer />, { client: host(), state: startedState() });
    await screen.findByRole('button', { name: MODEL_WORD });
    act(() => useSwitcher.getState().open(switcherScope('s1', 'p1'), 'search', null, true));
    const tray = await screen.findByRole('dialog', { name: C.label });
    expect(await within(tray).findByTestId('agent-switch')).toBeInTheDocument();
    expect(within(tray).getByText(C.continueElsewhere.heading('Add farewell'))).toBeInTheDocument();
    expect(within(tray).queryByTestId('agent-switch-claude')).toBeNull();
  });
});
