import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OUTSIDE_CHATS } from '#config';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip as Strip } from './ProjectStrip';
import { StartedElsewhere } from './StartedElsewhere';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import type { OutsideChat, OutsideList } from '../host/rpc';
import { startLabsFeed, useLabsStore } from '../store/labs';

/** ticket 716 (was ticket 63/113 Import from terminal…): the menu lives on every place; the dialog is mounted once for the window. */
const ProjectStrip = () => <><Strip /><StartedElsewhere /></>;

const P = '11111111-1111-4111-8111-111111111111';
const state = {
  windowProjectIds: [P], activeProjectId: P,
  projects: { [P]: makeProject({ id: P, name: 'site', kind: 'repo', path: '/r/site' }) },
};
const now = Date.now();
const chat = (over: Partial<OutsideChat>): OutsideChat => ({
  cli: 'claude', nativeId: 'n', projectId: P, title: 't', lastModified: now - 60_000, count: 2, countUnit: 'messages', readable: true, hidden: false, ...over,
});
const rows: OutsideChat[] = [
  chat({ cli: 'grok', nativeId: 'g1', title: 'Retry budget', count: 4 }),
  chat({ cli: 'antigravity', nativeId: 'a1', title: 'Sitemap', count: 7, countUnit: 'steps', readable: false, lastModified: now - 3 * 3_600_000 }),
];
const list = (over: Partial<OutsideList> = {}): OutsideList => ({ projectId: P, allowed: true, chats: rows, hiddenCount: 0, unreadable: [], scannedAt: now, ...over });
const labRow = (state: 'off' | 'limited' | 'on', projects: string[] = []) => ({
  id: OUTSIDE_CHATS.labId, name: 'Chats started elsewhere', what: 'w', writes: 'w', since: '0.1.57', ships: 'limited' as const, limited: { kind: 'projects' as const }, state, projects, cap: null,
});

const openDialog = async (user: ReturnType<typeof renderWithIdx>['user']) => {
  await user.click(screen.getByRole('button', { name: 'site: project actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'More' })); // ticket 639: a rare row, under More ▸
  await user.click(screen.getByRole('menuitem', { name: OUTSIDE_CHATS.copy.menuItem }));
  return screen.getByRole('dialog', { name: OUTSIDE_CHATS.copy.title });
};

describe('ticket 716: project menu ▸ Chats started elsewhere…', () => {
  it('lists every CLI\'s chats (mark, age, size), previews one read-only and opens one here', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('limited', [P])] }, load: 'ready' });
    const client = createFakeHost({
      'outside.list': () => list(),
      'outside.preview': (p) => ({ cli: p.cli, nativeId: p.nativeId, readable: true, messages: [{ role: 'user', text: 'Set the retry budget' }, { role: 'assistant', text: 'Done.' }], omitted: 0 }),
      'outside.open': (p) => makeSession({ id: 'adopted', projectId: p.projectId, kind: 'grok', providerSessionId: p.nativeId }),
    });
    const { user, store } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openDialog(user);
    const ul = await within(dialog).findByRole('list', { name: OUTSIDE_CHATS.copy.title });
    const items = within(ul).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Retry budget');
    expect(items[0]).toHaveTextContent('1m ago · 4 messages · Grok');
    expect(items[1]).toHaveTextContent('7 steps · Antigravity');
    expect(within(items[0]!).getByRole('img', { name: /Grok/ })).toBeInTheDocument();
    expect(within(dialog).queryByText(OUTSIDE_CHATS.copy.turnOnTitle)).toBeNull();
    await user.click(within(items[0]!).getByRole('button', { name: 'Preview Retry budget' }));
    expect(await within(items[0]!).findByText('Set the retry budget')).toBeInTheDocument();
    expect(client.calls).toContainEqual({ method: 'outside.preview', params: { projectId: P, cli: 'grok', nativeId: 'g1' } });
    await user.click(within(items[0]!).getByRole('button', { name: `${OUTSIDE_CHATS.copy.open} Retry budget` }));
    expect(client.calls).toContainEqual({ method: 'outside.open', params: { projectId: P, cli: 'grok', nativeId: 'g1', permissionMode: expect.any(String) } });
    expect(store.getState().activeSessionByProject[P]).toBe('adopted');
    expect(screen.queryByRole('dialog', { name: OUTSIDE_CHATS.copy.title })).toBeNull();
  });

  it('switch not on for this project: only Claude chats come back, and one button turns it on here', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('limited', [])] }, load: 'ready' });
    const client = createFakeHost({
      'outside.list': () => list({ allowed: false, chats: [chat({ nativeId: 'c1', title: 'Fix the build' })] }),
      'labs.set': (p) => ({ features: [labRow(p.state ?? 'limited', p.projects ?? [])] }),
      'labs.get': () => ({ features: [labRow('limited', [])] }),
    });
    const stop = startLabsFeed(client);
    const { user } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openDialog(user);
    expect(await within(dialog).findByText('Fix the build')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: OUTSIDE_CHATS.copy.turnOn }));
    expect(client.calls).toContainEqual({ method: 'labs.set', params: { id: OUTSIDE_CHATS.labId, state: 'limited', projects: [P] } });
    stop();
  });

  it('Hide asks the host and reads again; hidden chats fold under "N hidden" with Show again; unreadable CLIs are named', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    let hidden = false;
    const client = createFakeHost({
      'outside.list': (p) => (p.includeHidden
        ? list({ chats: [rows[0]!, { ...rows[1]!, hidden: true }], hiddenCount: 1 })
        : list({ chats: hidden ? [rows[0]!] : rows, hiddenCount: hidden ? 1 : 0, unreadable: [{ cli: 'cursor', reason: "Can't read Cursor history: its database could not be opened" }] })),
      'outside.hide': () => { hidden = true; return null; },
    });
    const { user } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openDialog(user);
    expect(await within(dialog).findByText("Can't read Cursor history: its database could not be opened")).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Hide Sitemap' }));
    expect(client.calls).toContainEqual({ method: 'outside.hide', params: { projectId: P, cli: 'antigravity', nativeId: 'a1', hidden: true } });
    await user.click(await within(dialog).findByRole('button', { name: OUTSIDE_CHATS.copy.hiddenFold(1) }));
    expect(await within(dialog).findByRole('button', { name: OUTSIDE_CHATS.copy.unhide })).toBeInTheDocument();
  });

  it('a failed listing offers Try again; an empty folder is calm', async () => {
    let fail = true;
    const client = createFakeHost({ 'outside.list': () => { if (fail) throw new Error('stores unreadable'); return list({ chats: [] }); } });
    const { user } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openDialog(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('stores unreadable');
    fail = false;
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText(OUTSIDE_CHATS.copy.empty)).toBeInTheDocument();
  });

  it('ticket 113: a sandbox offers it too (one menu for every place)', async () => {
    const { user } = renderWithIdx(<ProjectStrip />, { state: { ...state, projects: { [P]: makeProject({ id: P, name: 'site', kind: 'sandbox', quick: false }) } } });
    await user.click(screen.getByRole('button', { name: 'site: project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: OUTSIDE_CHATS.copy.menuItem })).toBeInTheDocument();
  });
});
