import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { foldMemory } from '../store/foldMemory';
import { filesFoldScope } from '../panel/filesFoldScope';
import { FileRevealEngine } from './FileRevealEngine';
import { useFilesReveal } from './filesReveal';

const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }), p2: makeProject({ id: 'p2', path: '/work/other' }) }, rightPanel: { open: false, tab: 'details' as const } };

describe('ticket 1789: a chat shows a file in the Files panel (idx_file_reveal)', () => {
  it('the window of that project opens the Files tab, opens the folders down to the file and marks its row', () => {
    const client = createFakeHost({});
    const { store } = renderWithIdx(<FileRevealEngine />, { client, state });
    act(() => { client.emit('ui.revealFile', { projectId: 'p1', path: 'src/lib/deep.ts', dir: false }); });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(useFilesReveal.getState().at).toMatchObject({ projectId: 'p1', path: 'src/lib/deep.ts', dir: false });
    expect(foldMemory.get(filesFoldScope('p1'), 'src/lib')).toBe(true);
    expect(foldMemory.get(filesFoldScope('p1'), 'src')).toBe(true);
  });
  it('a folder opens itself too; a window showing another project does nothing', () => {
    const client = createFakeHost({});
    const { store } = renderWithIdx(<FileRevealEngine />, { client, state });
    act(() => { client.emit('ui.revealFile', { projectId: 'p2', path: 'x/y.ts', dir: false }); });
    expect(store.getState().rightPanel.open).toBe(false);
    act(() => { client.emit('ui.revealFile', { projectId: 'p1', path: 'src/lib', dir: true }); });
    expect(foldMemory.get(filesFoldScope('p1'), 'src/lib')).toBe(true);
  });
});
