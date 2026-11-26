import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatAge } from '../lib/format';
import { useSettingReveal } from '../settings/reveal';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { CommandPalette } from './CommandPalette';

const now = Date.now();
const state = {
  paletteOpen: true,
  activeProjectId: null,
  projects: {
    p1: makeProject({ id: 'p1', name: 'billing-api', kind: 'repo', quick: false, lastOpenedAt: 3 }),
    p2: makeProject({ id: 'p2', name: 'stenograph', kind: 'repo', quick: false, lastOpenedAt: 2 }),
  },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Plan the pricing page', status: 'idle', lastActivityAt: now - 5 * 60_000, lastEventAt: now - 50 * 60_000 }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Pricing copy review', status: 'needs_you', lastActivityAt: now - 2 * 3_600_000 }),
    c: makeSession({ id: 'c', projectId: 'p2', title: 'Pricing for the API tier', status: 'idle', lastActivityAt: now - 3 * 86_400_000 }),
    e: makeSession({ id: 'e', projectId: 'p1', title: 'Pricing sheet draft', status: 'idle', lastActivityAt: now - 3 * 3_600_000 }),
    d: makeSession({ id: 'd', projectId: 'p2', title: 'Long export finished', preview: 'Export everything to CSV in the background.', status: 'idle' }),
  },
};
const box = () => screen.getByRole('textbox', { name: 'Search projects, chats and commands' });

describe('ticket 935: settings in ⌘K', () => {
  it('"display size" finds the setting with its value; Enter opens Appearance and asks for the row', async () => {
    usePrefs.getState().update({ displaySize: 'comfortable' });
    const { user, store } = renderWithIdx(<CommandPalette />, { state });
    await user.type(box(), 'display size');
    const group = await screen.findByRole('group', { name: 'Settings' });
    const first = within(group).getAllByRole('option')[0]!;
    expect(first).toHaveTextContent('Display size');
    expect(first).toHaveTextContent('Appearance');
    expect(first.querySelector('[data-option-meta]')).toHaveTextContent('Comfortable');
    // the first row of the list is the setting, so Enter opens it
    expect(screen.getAllByRole('option')[0]).toBe(first);
    await user.keyboard('{Enter}');
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'appearance', paletteOpen: false });
    expect(useSettingReveal.getState().target).toMatchObject({ page: 'appearance', key: 'displaySize' });
    useSettingReveal.getState().done();
    usePrefs.getState().update({ displaySize: 'auto' });
  });
  it('plain words find settings too ("zoom", "dark mode")', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state });
    await user.type(box(), 'zoom');
    expect(within(await screen.findByRole('group', { name: 'Settings' })).getAllByRole('option')[0]).toHaveTextContent('Display size');
    await user.clear(box());
    await user.type(box(), 'dark mode');
    expect(within(await screen.findByRole('group', { name: 'Settings' })).getAllByRole('option')[0]).toHaveTextContent('Colour scheme');
  });
});

describe('ticket 935 / IDX-1538: clean chat rows', () => {
  it('one Chats group; each row reads state, title, project, agent, age in fixed columns; no preview beside the title', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state });
    await user.type(box(), 'pricing');
    // "Long export finished" does not match "pricing" through its preview's scattered letters
    expect(screen.queryByRole('option', { name: /Long export finished/ })).toBeNull();
    const chats = await screen.findByRole('group', { name: 'Chats' });
    // IDX-1538: grouped by kind, not by project: no "Chats in <project>" heading.
    expect(screen.queryByRole('group', { name: /^Chats in / })).toBeNull();
    const rows = within(chats).getAllByRole('option');
    expect(rows.map((o) => o.querySelector('[data-option-title]')?.textContent)).toEqual(['Pricing sheet draft', 'Pricing for the API tier', 'Plan the pricing page']);
    // the project sits in its own column on every row
    expect(rows.map((o) => o.querySelector('[data-palette-project]')?.textContent)).toEqual(['billing-api', 'stenograph', 'billing-api']);
    // every row wears its state glyph (an idle chat too), so the titles share one left edge
    for (const r of rows) expect(within(r).getByRole('img')).toBeInTheDocument();
    // IDX-1163: a chat that waits on you is listed once, in the Needs you section above, not again under Chats
    expect(within(chats).queryByRole('option', { name: /Pricing copy review/ })).toBeNull();
    expect(within(within(screen.getByRole('group', { name: 'Needs you' })).getByRole('option', { name: /Pricing copy review/ })).getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
    // the age is the sidebar's: last activity, its short form
    expect(screen.getByRole('option', { name: /Plan the pricing page/ }).querySelector('[data-option-meta]')).toHaveTextContent(formatAge(5 * 60_000));
    // a title match is one line: no second line without a message match
    expect(screen.getByRole('option', { name: /Plan the pricing page/ }).querySelector('[data-option-second]')).toBeNull();
  });
  it('the arrow keys walk the rows in the order they are drawn', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state });
    await user.type(box(), 'pricing');
    await screen.findByRole('group', { name: 'Chats' });
    const drawn = screen.getAllByRole('option').map((o) => o.id);
    const visited: string[] = [];
    for (let i = 0; i < drawn.length; i++) {
      visited.push(box().getAttribute('aria-activedescendant')!);
      await user.keyboard('{ArrowDown}');
    }
    expect(visited).toEqual(drawn);
    await waitFor(() => expect(box().getAttribute('aria-activedescendant')).toBe(drawn[0]));
  });
});
