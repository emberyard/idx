import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { RichText } from './parts/rich';
import { Home } from './screens/Home';
import { NewChat } from './screens/NewChat';
import { NO_SAFETY, setHome, usePhone } from './store';
import { textScale } from './textScale';
import { nextAction, useV2 } from './v2';

/** IDX-922 audit follow-up: markdown without raw marks, search, honest New chat, error next step, the phone's text size. */
const W = PHONE_WEB.copy;
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, pinned: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string, title: string): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: Date.now() - 60_000, pinned: false, archived: false } as Session);
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const reset = (over: Partial<ReturnType<typeof usePhone.getState>> = {}) => usePhone.setState({
  conn: 'online', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, fromCache: false, lastOnlineAt: null, waiting: {}, ...over,
});
afterEach(() => { cleanup(); reset(); useV2.setState({ on: false, checked: false }); });

describe('answers read as text, never as marks', () => {
  it('bold, italic, links, rules and deep headings render; no ** or #### is left on screen', () => {
    const { container } = render(<RichText text={'**Done** and *mostly* fine, see [the PR](https://example.com/pr).\n\n---\n\n#### Small heading\n\nتم **إصلاح** الصفحة'} />);
    expect(container.querySelectorAll('strong')).toHaveLength(2);
    expect(container.querySelector('em')!.textContent).toBe('mostly');
    expect(container.querySelector('a')!.getAttribute('href')).toBe('https://example.com/pr');
    expect(container.querySelector('a')!.getAttribute('rel')).toContain('noopener');
    expect(container.querySelector('hr')).not.toBeNull();
    expect(container.querySelector('h3')!.textContent).toBe('Small heading');
    expect(container.textContent).not.toMatch(/\*\*|####|---/);
  });

  it('~~struck~~ text is struck, not shown with tildes', () => {
    const { container } = render(<RichText text={'Old plan ~~was wrong~~ is fixed'} />);
    expect(container.querySelector('del')!.textContent).toBe('was wrong');
    expect(container.textContent).not.toContain('~~');
  });

  it('a link that is not http(s) stays text', () => {
    const { container } = render(<RichText text={'[click](javascript:alert(1))'} />);
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('Inbox search', () => {
  it('finds chats and projects by name on this phone, and says when nothing matches', async () => {
    reset();
    setHome({ projects: [project], sessions: [session('a', 'Fix the login page'), { ...session('b', 'Crop hero'), preview: 'Keep the face box in frame' }], attention: [], profiles: [] });
    render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
    await userEvent.type(screen.getByTestId('inbox-search'), 'login');
    expect(screen.getByTestId('search-chats').textContent).toContain('Fix the login page');
    expect(screen.getByTestId('search-chats').textContent).not.toContain('Crop hero');
    await userEvent.clear(screen.getByTestId('inbox-search'));
    await userEvent.type(screen.getByTestId('inbox-search'), 'zzz');
    expect(screen.getByTestId('search-none').textContent).toBe(W.search.none);
    // An old chat is also found by its first message.
    await userEvent.clear(screen.getByTestId('inbox-search'));
    await userEvent.type(screen.getByTestId('inbox-search'), 'face box');
    expect(screen.getByTestId('search-chats').textContent).toContain('Crop hero');
  });
});

describe('New chat never dead-ends', () => {
  it('before the Mac answers it says so (not "no agent is set up"); with no projects it still starts a chat', () => {
    useV2.setState({ on: true });
    reset({ conn: 'offline' });
    const { unmount } = render(<ConnContext.Provider value={conn}><NewChat projectId="" /></ConnContext.Provider>);
    expect(screen.getByTestId('new-chat-unknown').textContent).toBe(W.newChatEmpty.unknownYet);
    expect(document.body.textContent).not.toContain('No agent is set up');
    unmount();
    reset();
    setHome({ projects: [], sessions: [], attention: [], profiles: [] });
    render(<ConnContext.Provider value={conn}><NewChat projectId="" /></ConnContext.Provider>);
    expect(screen.getByTestId('new-chat-no-projects').textContent).toBe(W.newChatEmpty.noProjectsYet);
    expect(screen.getByTestId('sheet-project')).toHaveValue('');
    expect(screen.queryByRole('link', { name: /New project/ })).toBeNull();
  });
});

describe('the next step follows the state', () => {
  it('a turn that stopped with an error asks how to go on, even when its last sentence was a question', () => {
    const r = { files: { count: 0, add: 0, del: 0, list: [], diff: false }, summaryId: 's', outcome: 'failed', detail: { question: 'Should I retry?' } } as unknown as ChatResult;
    expect(nextAction(r)).toEqual({ kind: 'failed' });
  });
});

describe('the phone\'s text size', () => {
  it('scales with iOS Text Size, never below 1 and never above the iPhone app\'s limit; an unknown size is 1', () => {
    expect(textScale(17)).toBe(1);
    expect(textScale(14)).toBe(1);
    expect(textScale(23)).toBe(1.35);
    expect(textScale(53)).toBe(PHONE_WEB.textScaleMax);
    expect(textScale(Number.NaN)).toBe(1);
  });
});
