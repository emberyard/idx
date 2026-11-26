import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_LINK } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ContinuedLinks } from './ContinuedLinks';
import { startHandoff } from './RecapCard';

const peer = (sessionId: string, title: string) => ({ sessionId, title, kind: 'claude', at: 1 });

describe('IDX-1497 Continued from / Continued in', () => {
  it('the later chat names the earlier one at its top, as a chat link', async () => {
    const host = createFakeHost({ 'context.forks': () => ({ parent: peer('old-chat', 'Plan the release'), children: [] }) });
    renderWithIdx(<><ContinuedLinks sessionId="new-chat" where="top" /><ContinuedLinks sessionId="new-chat" where="end" /></>, { client: host });
    const line = await waitFor(() => { const el = document.querySelector('[data-continued="from"]'); expect(el).not.toBeNull(); return el!; });
    expect(line.textContent).toBe(`${CHAT_LINK.copy.continuedFrom} Plan the release`);
    expect(screen.getByRole('link', { name: 'Plan the release' }).getAttribute('data-chat-link')).toBe('old-chat');
    expect(document.querySelector('[data-continued="in"]')).toBeNull();
  });

  it('the earlier chat names the later ones at its end, newest first, the rest counted', async () => {
    const kids = ['a', 'b', 'c', 'd', 'e'].map((x) => peer(`k-${x}`, `Part ${x}`));
    const host = createFakeHost({ 'context.forks': () => ({ parent: null, children: kids }) });
    renderWithIdx(<><ContinuedLinks sessionId="old-chat" where="top" /><ContinuedLinks sessionId="old-chat" where="end" /></>, { client: host });
    const line = await waitFor(() => { const el = document.querySelector('[data-continued="in"]'); expect(el).not.toBeNull(); return el!; });
    expect(line.textContent).toBe(`${CHAT_LINK.copy.continuedIn} Part a, Part b, Part c ${CHAT_LINK.copy.continuedMore(2)}`);
    expect([...line.querySelectorAll('a[data-chat-link]')].map((a) => a.getAttribute('data-chat-link'))).toEqual(['k-a', 'k-b', 'k-c']);
    expect(document.querySelector('[data-continued="from"]')).toBeNull();
  });

  it('nothing shows for a chat with no link', async () => {
    const host = createFakeHost({ 'context.forks': () => ({ parent: null, children: [] }) });
    renderWithIdx(<><ContinuedLinks sessionId="x" where="top" /><ContinuedLinks sessionId="x" where="end" /></>, { client: host });
    await waitFor(() => expect(host.calls.filter((c) => c.method === 'context.forks')).toHaveLength(2));
    expect(document.querySelector('[data-continued]')).toBeNull();
  });

  it('Start fresh with notes marks the draft so its first send links the two chats (no fork review card)', async () => {
    const P = 'p1';
    const parent = makeSession({ id: 's1', projectId: P, kind: 'claude', profileId: 'c1', title: 'Fix the build' });
    const store = createIdxStore('w1', {
      activeProjectId: P, windowProjectIds: [P], projects: { [P]: makeProject({ id: P, kind: 'repo' }) }, sessions: { s1: parent },
      profiles: [makeProfile({ id: 'c1', provider: 'claude' })], activeSessionByProject: { [P]: 's1' },
      draft: { model: null, mode: 'ask', profileId: 'c1' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(createFakeHost({}), store);
    const facts = { sessionId: 's1', kind: 'claude', firstAsks: [], lastAsks: [], lastReply: null, files: { count: 0, add: 0, del: 0, paths: [] }, ticket: null, pr: null, contextTokens: null, compacted: false, transcriptPath: null, messageCount: 0 } as unknown as ChatRecap;
    await startHandoff(actions, store, 's1', facts);
    expect(store.getState().forkPending).toEqual({ projectId: P, parentId: 's1', via: 'handoff' });
  });
});
