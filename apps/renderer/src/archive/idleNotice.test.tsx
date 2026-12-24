import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { useLaunchNotes } from '../store/launchNotes';
import { placeMenu } from '../shell/placeMenu';
import { makeProject } from '../test/fixtures';
import { useIdleArchiveNotice } from './useIdleArchiveNotice';

function Probe() { useIdleArchiveNotice(); return null; }

describe('ticket 174: nothing disappears silently', () => {
  it('says once how many idle sandboxes were archived, with a View action that opens the Archive', async () => {
    useToasts.setState({ items: [] }); useLaunchNotes.setState({ notes: [] });
    const { store } = renderWithIdx(<Probe />, { client: createFakeHost({ 'archive.takeNotice': () => ({ idleSandboxes: 3, emptyChats: 0 }) }), state: { boot: { status: 'ready' } as never } });
    await waitFor(() => expect(useLaunchNotes.getState().notes.map((t) => t.text)).toEqual(['3 idle scratch folders archived']));
    expect(useToasts.getState().items).toEqual([]); // ticket 1806: nothing floats over the page
    useLaunchNotes.getState().notes[0]!.action!.onClick();
    expect(store.getState()).toMatchObject({ view: 'projects', archivedProjectsOpen: true });
  });
  it('ticket 176: says how many empty chats were archived, with View', async () => {
    useLaunchNotes.setState({ notes: [] });
    renderWithIdx(<Probe />, { client: createFakeHost({ 'archive.takeNotice': () => ({ idleSandboxes: 0, emptyChats: 4 }) }), state: { boot: { status: 'ready' } as never } });
    await waitFor(() => expect(useLaunchNotes.getState().notes.map((t) => t.text)).toEqual(['4 empty chats archived']));
    expect(useLaunchNotes.getState().notes[0]!.action?.label).toBe('View');
  });
  it('is silent when nothing was archived', async () => {
    useToasts.setState({ items: [] }); useLaunchNotes.setState({ notes: [] });
    const client = createFakeHost({ 'archive.takeNotice': () => ({ idleSandboxes: 0, emptyChats: 0 }) });
    renderWithIdx(<Probe />, { client, state: { boot: { status: 'ready' } as never } });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'archive.takeNotice')).toBe(true));
    expect(useToasts.getState().items).toEqual([]);
    expect(useLaunchNotes.getState().notes).toEqual([]);
  });
  it("the project's own menu has Archive of this project (N)", () => {
    const calls: unknown[] = [];
    const actions = { archivedCount: () => 4, openArchive: (o: unknown) => calls.push(o) } as never;
    const p = makeProject({ id: 'p1', name: 'site', kind: 'repo' });
    const entry = placeMenu(p, actions, { rename: () => undefined, openIn: () => [] })
      .flatMap((e) => (e.kind === 'item' && e.submenu ? e.submenu : [e])).find((e) => e.kind === 'item' && e.id === 'archived-chats'); // ticket 639: under More ▸
    expect(entry).toMatchObject({ label: 'Archive of this project (4)' });
    (entry as { onSelect(): void }).onSelect();
    expect(calls).toEqual(['p1']);
  });
});
