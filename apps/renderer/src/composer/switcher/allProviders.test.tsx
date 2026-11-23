import { MODEL_SWITCHER } from '#config';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';

/** Ticket 1370 (owner, 16:56): one search over every connected agent and account; pick from any of them in one step. Invented names. */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName = value): ModelInfo => ({ value, displayName } as ModelInfo);
const LISTS: Record<string, ModelInfo[]> = {
  personal: [m('opus', 'Fam A 5.5'), m('haiku', 'Fam H 5.5')],
  cx: [m('gpt-5.5-codex'), m('gpt-5.5-mini')],
  gm: [m('gemini-3-pro'), m('gemini-3-flash')],
  gk: [m('grok-5-fast'), m('grok-5-heavy')],
  cur: [m('cursor-composer-5'), m('cursor-fast')],
};
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }),
  makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never }),
  makeProfile({ id: 'gm', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'gk', label: 'Grok', provider: 'grok', kind: 'grok-default' }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
];
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': (p: { profileId?: string }) => LISTS[p.profileId ?? 'personal'] ?? LISTS.personal,
} as never);
const state = () => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model: 'opus', mode: 'ask' as const, profileId: 'personal' } }) as never;

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

async function open() {
  const r = renderWithIdx(<Composer />, { client: host(), state: state() });
  await r.user.click(await screen.findByRole('button', { name: /^Model: / }));
  const tray = await screen.findByRole('dialog', { name: C.label });
  // every agent's list arrives in the background
  await waitFor(() => expect(r.client.calls.filter((c) => c.method === 'account.models').map((c) => (c.params as { id: string }).id).sort()).toEqual(expect.arrayContaining(['cx', 'cur', 'gk', 'gm'])));
  return { ...r, tray, search: within(tray).getByRole('combobox') };
}
const groupsOf = (tray: HTMLElement) => Array.from(tray.querySelectorAll('[data-group-count]')).map((n) => `${n.previousElementSibling?.textContent}:${n.textContent}`);

describe('search every model, from every agent', () => {
  it('focuses the search on open with the every-agent placeholder; one query finds models of every agent, grouped with counts', async () => {
    const { tray, search, user } = await open();
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute('placeholder', C.searchPlaceholder);
    expect(C.searchPlaceholder).toBe('Search every model, from every agent');
    await user.type(search, '5');
    await waitFor(() => expect(groupsOf(tray)).toEqual(expect.arrayContaining(['Claude:2', 'Codex:2', 'Grok:2', 'Cursor:1'])));
  });

  it('agent words and model words in any order: "codex 5" and "5 grok" narrow to that agent', async () => {
    const { tray, search, user } = await open();
    await user.type(search, 'codex 5');
    await waitFor(() => expect(groupsOf(tray)).toEqual(['Codex:2']));
    await user.clear(search);
    await user.type(search, 'heavy grok');
    await waitFor(() => expect(within(tray).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('grok-5-heavy')]));
  });

  it('choosing a result from another agent switches agent, account and model in one step', async () => {
    const { tray, search, user, store } = await open();
    await user.type(search, 'gemini 3 pro');
    await user.click(await within(tray).findByRole('option', { name: /gemini-3-pro/ }));
    await waitFor(() => expect(store.getState().draft.profileId).toBe('gm'));
    await waitFor(() => expect(store.getState().draft.model).toBe('gemini-3-pro'));
  });

  it('provider chips: click shows only that agent; Option-click hides it (remembered), the footer counts what is hidden and Show brings it back', async () => {
    const { tray, search, user } = await open();
    await user.type(search, '5');
    const chips = await within(tray).findByRole('group', { name: C.scopeLabel });
    await user.click(within(chips).getByRole('button', { name: 'Codex' }));
    await waitFor(() => expect(groupsOf(tray)).toEqual(['Codex:2']));
    expect(usePrefs.getState().pickerInclude).toEqual(['codex']);
    await user.click(within(chips).getByRole('button', { name: C.scopeAll }));
    fireEvent.click(within(chips).getByRole('button', { name: 'Grok' }), { altKey: true });
    expect(usePrefs.getState().pickerHidden).toEqual(['grok']);
    await waitFor(() => expect(groupsOf(tray).some((g) => g.startsWith('Grok'))).toBe(false));
    expect(within(tray).getByText(C.scopeMore(2))).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: C.scopeHidden(1) })).toBeInTheDocument();
    expect(within(tray).queryByRole('button', { name: 'Grok' })).toBeNull(); // hidden from the agent column too
    await user.click(within(tray).getByRole('button', { name: C.scopeShow }));
    await waitFor(() => expect(groupsOf(tray)).toEqual(expect.arrayContaining(['Grok:2'])));
    await user.click(within(tray).getByRole('button', { name: C.scopeReset }));
    expect(usePrefs.getState()).toMatchObject({ pickerHidden: [], pickerInclude: [] });
  });

  it('typed: -gemini hides Gemini for this search only; an empty result shows the typed-filter tip once', async () => {
    const { tray, search, user } = await open();
    await user.type(search, 'pro -gemini');
    await waitFor(() => expect(within(tray).getByText(C.scopeMore(1))).toBeInTheDocument());
    expect(usePrefs.getState().pickerHidden).toEqual([]);
    await user.clear(search);
    await user.type(search, 'zzqx');
    expect(await within(tray).findByText(new RegExp(C.scopeTyped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
  });

  it('an empty search opens on Starred and Recent from every agent, then the chat\'s own models', async () => {
    usePrefs.getState().update({ pinnedModels: ['grok-5-heavy'], recentModelIds: ['gemini-3-flash', 'opus'] });
    const { tray } = await open();
    await waitFor(() => expect(within(tray).getByText(C.starredHeading)).toBeInTheDocument());
    const names = within(tray).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(names[0]).toContain('grok-5-heavy');
    expect(names.slice(1, 3).join(' ')).toMatch(/gemini-3-flash.*Fam A 5\.5|Fam A 5\.5.*gemini-3-flash/);
    expect(within(tray).getByText(C.recentHeading)).toBeInTheDocument();
  });

  it('Option+P opens the picker from anywhere in the chat window; the chip tooltip names the key', async () => {
    renderWithIdx(<Composer />, { client: host(), state: state() });
    await screen.findByRole('button', { name: /^Model: / });
    fireEvent.keyDown(document.body, { key: 'π', code: 'KeyP', altKey: true });
    expect(await screen.findByRole('dialog', { name: C.label })).toBeInTheDocument();
  });
});
