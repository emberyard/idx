import { CHAT_MEMORY } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useMemoryShown } from '../details/memoryShown';
import { useLabsStore } from '../store/labs';
import { useSubagentBoard } from '../subagents/boardStore';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from './SessionHeader';

/** The chat menu opens the chat memory record in Details, in a plain chat with nothing opened there. */
const P = 'p1';
const lab = (projects: string[]) => ({ features: [{ id: CHAT_MEMORY.labId, name: 'Chat memory record', what: 'w', writes: 'w', since: '0.1.0', ships: 'limited' as const, limited: { kind: 'projects' as const }, state: 'limited' as const, projects, cap: null }] });

function render() {
  return renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state: {
    activeProjectId: P, projects: { [P]: makeProject({ id: P, path: '/work/idx' }) }, activeSessionByProject: { [P]: 's1' }, profiles: [makeProfile({ id: 'pf' })],
    sessions: { s1: makeSession({ id: 's1', projectId: P, kind: 'claude', profileId: 'pf', providerSessionId: 'prov-1', title: 'T' }) },
    messages: { s1: [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello.')] })] },
  } });
}

afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); useMemoryShown.getState().set(null); useSubagentBoard.getState().set(false); });

describe('chat menu: the memory record', () => {
  it('a row opens Details on the record for this chat, in front of the Sub-agents board', async () => {
    useLabsStore.setState({ snapshot: lab([P]), load: 'ready' });
    useSubagentBoard.getState().set(true);
    const { user, store } = render();
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    await user.click(within(screen.getByRole('menu', { name: 'Chat' })).getByRole('menuitem', { name: /^All actions/ }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${CHAT_MEMORY.copy.open}`) }));
    await waitFor(() => expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' }));
    expect(useMemoryShown.getState().chat).toBe('s1');
    expect(useSubagentBoard.getState().open).toBe(false);
  });

  it('no row while the switch does not allow the project', async () => {
    useLabsStore.setState({ snapshot: lab([]), load: 'ready' });
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    await user.click(within(screen.getByRole('menu', { name: 'Chat' })).getByRole('menuitem', { name: /^All actions/ }));
    await screen.findAllByRole('option', { name: /^Chat width/ });
    expect(screen.queryByRole('option', { name: new RegExp(`^${CHAT_MEMORY.copy.open}`) })).toBeNull();
  });
});
