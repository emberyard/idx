import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OUTSIDE_CHATS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { StartedElsewhereRow } from './StartedElsewhereRow';

/** ticket 716: the quiet "N started elsewhere" row under the project in front. */
const P = '11111111-1111-4111-8111-111111111111';
const state = { activeProjectId: P, projects: { [P]: makeProject({ id: P, name: 'site' }) } };
const lab = (projects: string[]) => ({ features: [{ id: OUTSIDE_CHATS.labId, name: 'Chats started elsewhere', what: 'w', writes: 'w', since: '0.1.57', ships: 'limited' as const, limited: { kind: 'projects' as const }, state: 'limited' as const, projects, cap: null }] });
const chats = [1, 2, 3].map((i) => ({ cli: 'grok' as const, nativeId: `g${i}`, projectId: P, title: `t${i}`, lastModified: 1, count: 1, countUnit: 'messages' as const, readable: true, hidden: false }));

afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('StartedElsewhereRow', () => {
  it('shows the count when the switch allows the project, and opens the dialog', async () => {
    useLabsStore.setState({ snapshot: lab([P]), load: 'ready' });
    const client = createFakeHost({ 'outside.list': () => ({ projectId: P, allowed: true, chats, hiddenCount: 0, unreadable: [], scannedAt: 1 }) });
    const { user, store } = renderWithIdx(<StartedElsewhereRow projectId={P} nested={false} />, { client, state });
    const row = await screen.findByRole('button', { name: /3 started elsewhere/ });
    await user.click(row);
    expect(store.getState().importFor).toBe(P);
  });

  it('nothing at all (and no host read) while the switch does not allow the project', async () => {
    useLabsStore.setState({ snapshot: lab([]), load: 'ready' });
    const client = createFakeHost({});
    renderWithIdx(<StartedElsewhereRow projectId={P} nested={false} />, { client, state });
    await waitFor(() => expect(screen.queryByRole('button', { name: /started elsewhere/ })).toBeNull());
    expect(client.calls.some((c) => c.method === 'outside.list')).toBe(false);
  });
});
