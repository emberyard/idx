import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIFECYCLE } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { draftMemory, scrollMemory } from '../store/restoreMemory';
import { Composer } from './Composer';

/** Polish A: the unsent draft belongs to its chat, survives switching and is saved for the next launch. */
const state = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) },
  messages: { s1: [], s2: [] },
};

describe('per-chat drafts', () => {
  it('switching chats parks the half-typed text and brings it back', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state });
    const box = () => screen.getByRole('textbox', { name: 'Message' });
    await user.type(box(), 'half a thought');
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(box()).toHaveValue('');
    await user.type(box(), 'other chat');
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(box()).toHaveValue('half a thought');
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(box()).toHaveValue('other chat');
  });

  it('IDX-1182: text typed while the first send creates the chat stays in the box when the draft becomes that chat', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: { p1: null } } });
    const box = () => screen.getByRole('textbox', { name: 'Message' });
    await user.type(box(), 'and again');
    act(() => store.setState({ activeSessionByProject: { p1: 's2' }, draftBecame: { from: 'p1', to: 's2' } }));
    expect(box()).toHaveValue('and again');
    expect(draftMemory.get('p1')).toBeNull();
    // An ordinary switch still parks the text with its chat.
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(box()).toHaveValue('');
  });

  it('a draft (with attachments) is written to local storage per chat and restored on the next mount', async () => {
    draftMemory.set('s1', { text: 'from last launch', attachments: [{ kind: 'text', name: 'Pasted text', text: 'a\nb\nc' }, { kind: 'image', path: '/tmp/x.png', name: 'x.png' }] }, true);
    expect(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}s1`)).toContain('from last launch');
    renderWithIdx(<Composer />, { state });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('from last launch');
    expect(screen.getByRole('button', { name: 'Remove x.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Pasted text' })).toBeInTheDocument();
  });

  it('IDX-346: a pasted-text chip and a file chip (with its size) survive a relaunch, and Send still sends the full pasted text', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `row ${i}`).join('\n');
    draftMemory.set('s1', { text: 'see this', attachments: [{ kind: 'text', name: 'Pasted text', text: long }, { kind: 'file', path: '/Users/r/spec.pdf', name: 'spec.pdf', size: 4300 }] }, true);
    const { user, client } = renderWithIdx(<Composer />, { state });
    expect(screen.getByRole('button', { name: /Pasted text, 30 lines/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^spec\.pdf, 4\.2 KB \u00b7 PDF/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const sent = client.calls.find((c) => c.method === 'session.send')?.params as { text: string; attachments: Array<{ path: string }> };
    expect(sent.text).toBe(`see this\n\nPasted text:\n\`\`\`\n${long}\n\`\`\``);
    expect(sent.attachments.map((a) => a.path)).toEqual(['/Users/r/spec.pdf']);
  });

  it('IDX-192: archiving a chat keeps its draft; Restore brings the text and attachment back', async () => {
    draftMemory.set('s2', { text: 'unsent thought', attachments: [{ kind: 'image', path: '/tmp/y.png', name: 'y.png' }] }, true);
    const { store, unmount } = renderWithIdx(<div />, { state });
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, s2: { ...s.sessions.s2!, archived: true } } })));
    expect(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}s2`)).toContain('unsent thought');
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, s2: { ...s.sessions.s2!, archived: false } } })));
    unmount();
    renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: { p1: 's2' } } });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('unsent thought');
    expect(screen.getByRole('button', { name: 'Remove y.png' })).toBeInTheDocument();
  });

  it('typing is saved after the debounce; an emptied draft removes its entry', async () => {
    const { user, unmount } = renderWithIdx(<Composer />, { state });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'keep me');
    unmount();
    expect(JSON.parse(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}s1`) ?? '{}').v.text).toBe('keep me');
    draftMemory.set('s1', { text: '  ', attachments: [] }, true);
    expect(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}s1`)).toBeNull();
  });
});

describe('scroll memory', () => {
  it('remembers px from the bottom per chat; the bottom (following) is stored as nothing', () => {
    scrollMemory.set('s1', 420);
    scrollMemory.flush();
    expect(scrollMemory.get('s1')).toBe(420);
    expect(localStorage.getItem(`${LIFECYCLE.scrollKeyPrefix}s1`)).toContain('420');
    scrollMemory.set('s1', null);
    scrollMemory.flush();
    expect(scrollMemory.get('s1')).toBeNull();
    expect(localStorage.getItem(`${LIFECYCLE.scrollKeyPrefix}s1`)).toBeNull();
  });
});

describe('concurrent-edit hint (Polish A)', () => {
  it('shows a calm line while another chat in the same folder is working, and never blocks sending', async () => {
    const busy = { ...state, sessions: { ...state.sessions, s2: makeSession({ id: 's2', projectId: 'p1', status: 'working' }) } };
    const { store, user, client } = renderWithIdx(<Composer />, { state: busy });
    expect(screen.getByTestId('concurrent-hint')).toHaveTextContent(LIFECYCLE.concurrentHint);
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(true);
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, s2: { ...s.sessions.s2!, status: 'idle' } } })));
    expect(screen.queryByTestId('concurrent-hint')).toBeNull();
  });
  it('a working chat in another folder does not count', () => {
    const other = { ...state, sessions: { ...state.sessions, s9: makeSession({ id: 's9', projectId: 'p9', status: 'working' }) } };
    renderWithIdx(<Composer />, { state: other });
    expect(screen.queryByTestId('concurrent-hint')).toBeNull();
  });
});
