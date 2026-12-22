import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPOSER, GROK_ERRORS } from '#config';
import { Composer } from '../composer/Composer';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createActions } from './actions';
import { loadMessages, storeSources } from './hydrate';
import { runResync } from './resync';
import { draftMemory } from './restoreMemory';
import { createIdxStore } from './store';

/** ticket 1868: the person's own words never vanish, never land in another chat and are never sent twice. */

async function reconnect(host: Parameters<typeof storeSources>[0], store: Parameters<typeof storeSources>[1]) {
  const offs = storeSources(host, store);
  await runResync();
  offs.forEach((off) => off());
}

const state = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) },
  messages: { s1: [makeMessage({ id: 'a', sessionId: 's1', role: 'user', parts: [textPart('earlier')] })], s2: [] },
};
const box = () => screen.getByRole('textbox', { name: 'Message' });
const queuedRow = makeMessage({ id: 'ghost', sessionId: 's1', role: 'user', queued: true, parts: [textPart('waiting')], ts: 9 });
const emptyPage = () => ({ messages: [], pendingPermissions: [] });

afterEach(() => { vi.useRealTimers(); });

describe('after a reconnect', () => {
  const booted = () => createIdxStore('w1', { boot: { status: 'ready', error: null }, windowProjectIds: ['p1'], ...state });


  it('drops a queued row the host no longer has, and keeps one that arrived while the page was on its way', async () => {
    const store = booted();
    store.setState({ messages: { s1: [queuedRow] } });
    const late = { ...queuedRow, id: 'late', ts: 10 };
    const host = createFakeHost({
      'session.messages': () => { store.setState((s) => ({ messages: { s1: [...s.messages.s1!, late] } })); return { messages: [], pendingPermissions: [] }; },
    });
    await loadMessages(host, store, 's1');
    expect(store.getState().messages.s1!.map((m) => m.id)).toEqual(['late']);
  });

  it('reads every loaded chat again: the one in front first, then those on screen, then the rest', async () => {
    const store = booted();
    const ready = { status: 'ready' as const, error: null };
    store.setState({
      messagesLoad: { s3: ready, s2: ready, s1: ready },
      columns: { p1: { slots: ['s1', 's2'], focus: 0 } },
      permissions: { s3: [makePermission({ id: 'old', sessionId: 's3' })] },
    });
    const host = createFakeHost({ 'session.messages': emptyPage, 'project.list': () => [state.projects.p1], 'session.list': () => Object.values(state.sessions) });
    await reconnect(host, store);
    expect(host.calls.filter((c) => c.method === 'session.messages').map((c) => (c.params as { sessionId: string }).sessionId)).toEqual(['s1', 's2', 's3']);
    expect(store.getState().permissions.s3).toEqual([]);
  });
});


describe('a failed send', () => {
  it('goes back to the chat it was sent from, with its attachments, when another chat is in front', async () => {
    let refuse: (e: Error) => void = () => undefined;
    const host = createFakeHost({ 'session.send': () => new Promise((_, reject) => { refuse = reject; }) });
    const { user, store } = renderWithIdx(<Composer />, { state, client: host });
    draftMemory.set('s1', { text: '', attachments: [] }, true);
    const paste = 'y'.repeat(COMPOSER.pasteInlineMaxChars + 1);
    fireEvent.paste(box(), { clipboardData: { files: [], types: ['text/plain'], getData: () => paste } });
    await user.type(box(), 'for chat one{Enter}');
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await user.type(box(), 'two');
    await act(async () => { refuse(new Error(GROK_ERRORS.not_signed_in)); });
    expect(box()).toHaveValue('two');
    expect(draftMemory.get('s1')?.attachments).toEqual([expect.objectContaining({ kind: 'text', text: paste })]);
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(box()).toHaveValue('for chat one');
  });
});

describe('a create that finishes after the person has left', () => {
  const draft = () => createIdxStore('w1', {
    activeProjectId: 'p1', view: 'chat', activeSessionByProject: { p1: null }, projects: state.projects, sessions: { s1: state.sessions.s1 },
    profiles: [makeProfile()], draft: { model: null, mode: 'ask', profileId: makeProfile().id },
  });
  const slow = () => {
    let done: () => void = () => undefined;
    const host = createFakeHost({ 'session.create': (p) => new Promise((resolve) => { done = () => resolve(makeSession({ id: 'new', projectId: p.projectId })); }) });
    return { host, finish: async () => { await vi.waitFor(() => expect(host.calls.some((c) => c.method === 'session.create')).toBe(true)); done(); } };
  };

  for (const [where, leave, want] of [
    ['another chat', { activeSessionByProject: { p1: 's1' } }, { chat: 's1', view: 'chat' }],
    ['Settings', { view: 'settings' as const }, { chat: null, view: 'settings' }],
  ] as const) {
    it(`does not pull them back from ${where}, and still sends the message`, async () => {
      const store = draft();
      const { host, finish } = slow();
      const sending = createActions(host, store).send({ text: 'hello', attachments: [], mode: 'send' });
      await Promise.resolve();
      store.setState(leave);
      await finish();
      await sending;
      expect(store.getState().activeSessionByProject.p1).toBe(want.chat);
      expect(store.getState().view).toBe(want.view);
      expect(host.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
    });
  }
});
