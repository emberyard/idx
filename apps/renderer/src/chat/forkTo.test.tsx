import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_ACTIONS, CHAT_FORK, CHAT_MEMORY } from '#config';
import type { LabsSnapshot } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { useLabsStore } from '../store/labs';
import type { Actions } from '../store/actions';
import { buildChatActions, chatFacts } from './chatActions';
import { ForkToCli, forkTargets, startFork, useForkTo } from './ForkToCli';

/** ticket 460 A3: Fork to another CLI: the dialog, the draft it opens (pack in the box, nothing sent), the menu row behind Labs. */

const P = '11111111-1111-4111-8111-111111111111';
const profiles = [makeProfile(), makeProfile({ id: 'grok1', label: 'Grok', provider: 'grok' }), makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-default', env: { IDX_AGY_PERSONAL_CHAT_OFF: '••••' } } as never)];
const parent = makeSession({ id: 's1', projectId: P, kind: 'claude', title: 'Parent', providerSessionId: 'prov-1' });
const lab = (state: 'on' | 'off'): LabsSnapshot => ({ features: [{ id: CHAT_MEMORY.labId, name: 'Chat memory record', what: 'w', writes: 'w', since: '0.1.57', ships: 'limited', limited: { kind: 'projects' }, state, projects: [], cap: null }] });
afterEach(() => { useForkTo.getState().close(); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('Fork to another CLI', () => {
  it('lists every chat-view account (an Antigravity account stored as Off, i.e. a terminal one, is left out)', () => {
    expect(forkTargets(profiles).map((p) => p.id)).toEqual(['personal', 'grok1']);
  });

  it('startFork: the pack goes into a New chat draft on the chosen account and model, the link waits for the first send; nothing is sent', async () => {
    const store = createIdxStore('w1', { sessions: { s1: parent }, profiles, activeProjectId: P });
    const calls: string[] = [];
    const actions = {
      openChat: vi.fn(async () => { calls.push('openChat'); }),
      newSession: vi.fn(async () => { calls.push('newSession'); store.setState((s) => ({ draft: { ...s.draft, profileId: 'personal' } })); return null; }),
      setDraftProfile: vi.fn((id: string) => { store.setState((s) => ({ draft: { ...s.draft, profileId: id } })); }),
    } as unknown as Actions;
    const client = { call: vi.fn(async () => ({ text: 'PACK TEXT' })) };
    expect(await startFork(client, actions, store, 's1', 'grok1', 'grok-code-fast')).toBe(true);
    expect(client.call).toHaveBeenCalledWith('context.pack', { chatId: 's1' });
    expect(calls).toEqual(['openChat', 'newSession']);
    const st = store.getState();
    expect(st.draft.profileId).toBe('grok1');
    expect(st.draft.model).toBe('grok-code-fast');
    // ticket 1857: the box stays empty; the pack is one Pasted text chip.
    expect(st.composerPut).toMatchObject({ key: P, text: '', pasted: ['PACK TEXT'] });
    expect(st.forkPending).toEqual({ projectId: P, parentId: 's1' });
    expect(client.call).toHaveBeenCalledTimes(1); // no session.create, no send
  });

  it('the dialog picks another CLI by default; Claude to Claude offers the native Fork instead', async () => {
    const client = createFakeHost({ 'account.models': () => ({ models: [], source: 'none' }) });
    const { user } = renderWithIdx(<ForkToCli />, { client, state: { sessions: { s1: parent }, profiles, activeProjectId: P } });
    act(() => useForkTo.getState().open('s1'));
    expect(await screen.findByRole('dialog', { name: CHAT_FORK.copy.title })).toBeInTheDocument();
    await waitFor(() => expect((document.querySelector('[data-fork-account="grok1"] input') as HTMLInputElement).checked).toBe(true));
    expect(document.querySelector('[data-fork-account="agy"]')).toBeNull();
    expect(screen.getByRole('button', { name: CHAT_FORK.copy.confirm })).toBeInTheDocument();
    await user.click(document.querySelector('[data-fork-account="personal"] input') as HTMLElement);
    expect(await screen.findByText(CHAT_FORK.copy.claudeNative)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CHAT_FORK.copy.useNative })).toBeInTheDocument();
  });

  it('ticket 1660: a hand-off opened from the account switch packs a Claude target instead of the native Fork', async () => {
    const two = [makeProfile(), makeProfile({ id: 'work', label: 'Work' })];
    const client = createFakeHost({ 'account.models': () => ({ models: [], source: 'none' }) });
    renderWithIdx(<ForkToCli />, { client, state: { sessions: { s1: parent }, profiles: two, activeProjectId: P } });
    act(() => useForkTo.getState().open('s1', { handoff: true, profileId: 'work' }));
    await waitFor(() => expect((document.querySelector('[data-fork-account="work"] input') as HTMLInputElement).checked).toBe(true));
    expect(document.querySelector('[data-fork-native]')).toBeNull();
    expect(screen.getByRole('button', { name: CHAT_FORK.copy.confirm })).toBeInTheDocument();
  });

  it('the chat menus offer it once something was said (finished lab, IDX-1680)', () => {
    const st = createIdxStore('w1', { sessions: { s1: parent }, profiles }).getState();
    const ops = { rename() {}, pin() {}, fork() {}, forkTo() {}, retry() {}, rewind() {}, stop() {}, archive() {}, popOut() {}, dockBack() {}, showTerminal() {}, showChat() {} };
    const ids = () => buildChatActions('sidebar', chatFacts(st, 's1', { inFront: false, resume: null })!, ops).filter((a) => !a.disabled).map((a) => a.id);
    useLabsStore.setState({ snapshot: lab('on'), load: 'ready' });
    expect(ids()).toContain('forkTo');
    expect(CHAT_ACTIONS.forkTo.label).toBe(CHAT_FORK.copy.action);
  });
});
