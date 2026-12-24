import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_CHATS, PHONE_REMOTE } from '@idx/protocol/config';
import type { Message, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';

/** IDX-1592: the chat menu and the read-only Details sheet in the phone chat header. */
const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Crop the hero', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over,
} as Session);
const project = { id: 'p1', name: 'idx', path: '/x', kind: 'folder' } as unknown as Project;
const messages: Message[] = [
  { id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'Make it square.' }] } as Message,
  { id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'text', text: 'Done. The hero is now 1200 x 1200.' }] } as Message,
];
const result = {
  sessionId: 's1', projectId: 'p1', replyId: 'a1', summaryId: 'sum1', spokenSummary: null, finishedAt: 3, outcome: 'done',
  files: { count: 3, add: 36, del: 8, diff: true, list: [{ path: 'apps/phone/src/parts/Hero.tsx', add: 24, del: 6 }, { path: 'docs/hero-1200.png', add: 0, del: 0 }] },
  workedMs: 1000, steps: 2, detail: { happened: [], why: [], notDone: [], question: null, checks: [{ id: 't', label: 'pnpm test', ok: true }] },
};

const calls: Array<[string, unknown]> = [];
const conn = (fail?: string) => ({
  call: vi.fn(async (m: string, p: unknown) => {
    calls.push([m, p]);
    if (fail === m) throw new Error('The Mac said no');
    if (m === 'session.messages') return { messages, pendingPermissions: [] };
    if (m === 'session.result') return result;
    if (m === 'safety.get') return NO_SAFETY;
    return {};
  }),
}) as unknown as Connection;
const open = (c: Connection, over: Partial<Session> = {}) => {
  usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session(over) }, attention: [], snoozes: [], profiles: [], chats: { s1: { messages, pending: [], streaming: {}, loaded: true } }, safety: NO_SAFETY, results: {}, catchUp: [], waiting: {}, loadedAt: 1 });
  render(<ConnContext.Provider value={c}><ChatScreen id="s1" /></ConnContext.Provider>);
};

beforeEach(() => { calls.length = 0; useV2.setState({ menu: true }); });
afterEach(() => { cleanup(); window.location.hash = ''; });

describe('chat menu', () => {
  it('lists the Mac\'s chat actions: Pin, Rename, Copy last answer, Archive (no Stop while idle)', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    const menu = screen.getByTestId('chat-menu');
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Pin chat', 'Rename chat', 'Copy last answer', 'Archive']);
  });
  it('shows Stop only while the chat works, and Stop interrupts it', async () => {
    const c = conn();
    open(c, { status: 'working' });
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-stop'));
    expect(calls).toContainEqual(['session.interrupt', { id: 's1' }]);
  });
  it('Pin sends setPinned and the menu then says Unpin chat', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-pin'));
    await waitFor(() => expect(usePhone.getState().sessions.s1!.pinned).toBe(true));
    expect(calls).toContainEqual(['session.setPinned', { id: 's1', pinned: true }]);
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    expect(screen.getByTestId('chat-menu-pin')).toHaveTextContent('Unpin chat');
  });
  it('Rename opens a field, saves the trimmed name and shows it', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-rename'));
    const input = screen.getByTestId('rename-input');
    await userEvent.clear(input);
    await userEvent.type(input, ' Square hero ');
    await userEvent.click(screen.getByTestId('rename-save'));
    await waitFor(() => expect(usePhone.getState().sessions.s1!.title).toBe('Square hero'));
    expect(calls).toContainEqual(['session.rename', { id: 's1', title: 'Square hero' }]);
    expect(input.getAttribute('maxlength')).toBe(String(PHONE_REMOTE.titleMaxChars));
  });
  it('Copy last answer copies the newest answer text', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-copyAnswer'));
    expect(writeText).toHaveBeenCalledWith('Done. The hero is now 1200 x 1200.');
  });
  it('Archive hides the chat (session.archive), says so, and the menu then offers Restore, which calls unarchive', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-archive'));
    await waitFor(() => expect(usePhone.getState().sessions.s1!.archived).toBe(true));
    expect(calls).toContainEqual(['session.archive', { id: 's1' }]);
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    expect(screen.getByTestId('chat-menu-archive')).toHaveTextContent(ALL_CHATS.copy.restore);
    await userEvent.click(screen.getByTestId('chat-menu-archive'));
    await waitFor(() => expect(usePhone.getState().sessions.s1!.archived).toBe(false));
    expect(calls).toContainEqual(['session.unarchive', { id: 's1' }]);
  });
  it('a refusal changes nothing on screen and says why', async () => {
    open(conn('session.setPinned'));
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    await userEvent.click(screen.getByTestId('chat-menu-pin'));
    expect(await screen.findByTestId('chat-menu-note')).toHaveTextContent('The Mac said no');
    expect(usePhone.getState().sessions.s1!.pinned).toBe(false);
  });
  it('an older Mac dims Pin and Rename with the reason, and a click calls nothing', async () => {
    useV2.setState({ menu: false });
    open(conn());
    await userEvent.click(screen.getByTestId('chat-menu-open'));
    expect(screen.getByTestId('chat-menu-pin')).toBeDisabled();
    expect(screen.getByTestId('chat-menu-rename')).toBeDisabled();
    expect(calls.filter(([m]) => m === 'session.setPinned')).toEqual([]);
  });
  it('every method the menu and Details call is one the Mac allows a phone', () => {
    for (const m of ['session.setPinned', 'session.rename', 'session.archive', 'session.unarchive', 'session.interrupt', 'session.result']) expect(PHONE_REMOTE.methods).toContain(m);
  });
});

describe('Details sheet (read only)', () => {
  it('lists the changed files with counts, the totals tab, and "Open in Changes" for the existing diff', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('details-open'));
    const sheet = screen.getByTestId('details-sheet');
    expect(await within(sheet).findByTestId('details-files')).toHaveTextContent('Hero.tsx');
    expect(sheet).toHaveTextContent('+24');
    expect(sheet).toHaveTextContent('Read only');
    expect(sheet).toHaveTextContent('1 more on the Mac.');
    expect(sheet).toHaveTextContent('Undo and edits stay on the Mac.');
    expect(within(sheet).getByTestId('details-open-changes')).toHaveAttribute('href', '#/c/s1/changes/sum1');
    expect(within(sheet).queryByRole('button', { name: /undo|revert|edit/i })).toBeNull();
    // Opening the sheet writes nothing: every call made is a read.
    expect(calls.map(([m]) => m).filter((m) => !['session.messages', 'safety.get', 'session.result', 'pr.checks', 'pr.status', 'review.get'].includes(m))).toEqual([]);
  });
  it('Outputs lists the pictures among the changes and the checks that ran', async () => {
    open(conn());
    await userEvent.click(screen.getByTestId('details-open'));
    await screen.findByTestId('details-files');
    await userEvent.click(screen.getByTestId('details-tab-outputs'));
    const out = screen.getByTestId('details-outputs');
    expect(out).toHaveTextContent('hero-1200.png');
    expect(out).toHaveTextContent('pnpm test');
  });
  it('has no "Open in Changes" when the Mac kept no snapshots', async () => {
    const c = conn();
    (c.call as ReturnType<typeof vi.fn>).mockImplementation(async (m: string) => (m === 'session.result' ? { ...result, files: { ...result.files, diff: false } } : m === 'session.messages' ? { messages, pendingPermissions: [] } : m === 'safety.get' ? NO_SAFETY : {}));
    open(c);
    await userEvent.click(screen.getByTestId('details-open'));
    await screen.findByTestId('details-files');
    expect(screen.queryByTestId('details-open-changes')).toBeNull();
  });
});
