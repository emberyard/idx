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

  it('a draft (with attachments) is written to local storage per chat and restored on the next mount', async () => {
    draftMemory.set('s1', { text: 'from last launch', attachments: [{ kind: 'text', name: 'Pasted text', text: 'a\nb\nc' }, { kind: 'image', path: '/tmp/x.png', name: 'x.png' }] }, true);
    expect(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}s1`)).toContain('from last launch');
    renderWithIdx(<Composer />, { state });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('from last launch');
    expect(screen.getByRole('button', { name: 'Remove x.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Pasted text' })).toBeInTheDocument();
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
