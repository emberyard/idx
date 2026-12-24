import { commandTitle } from '@idx/protocol/command-title';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_TEST_IDS, allowingRow, denyNoteMessage } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import type { Permission, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { PendingAllowHost, PendingAllowToasts, resetPendingAllows } from './parts/Approve';
import { PermissionCard } from './parts/PermissionCard';
import { NeedsCard } from './parts/NeedsCard';
import { Home } from './screens/Home';
import { useV2 } from './v2';
import { NO_SAFETY, keepLists, restoreLists, setHome, usePhone } from './store';

/** IDX-1185 web approvals: the shared undo store, one card, compact Inbox, Allow all low risk. Medium stays two presses. */
const call = vi.fn(async () => ({}));
const conn = { call, retryNow: vi.fn() } as unknown as Connection;
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'needs_you', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session);
const KNOWN: Record<'safe' | 'caution' | 'serious', string> = { safe: 'pnpm test', caution: 'pnpm install', serious: 'git reset --hard' };
const perm = (id: string, level: 'safe' | 'caution' | 'serious', title = 'Resize the hero images'): Permission =>
  ({ id, sessionId: id === 'r1' ? 's1' : id, tool: 'Bash', ts: 1, title, input: { command: KNOWN[level] }, description: `run ${id}`, risk: { level, reason: 'because' }, allowAlways: false } as unknown as Permission);

beforeEach(() => { vi.useFakeTimers(); call.mockClear(); resetPendingAllows(); usePhone.setState({ conn: 'online', safety: NO_SAFETY, waiting: {}, sessions: {}, attention: [], projects: [], loadedAt: 1, fromCache: false }); });
afterEach(() => { resetPendingAllows(); cleanup(); vi.useRealTimers(); window.location.hash = ''; });

const answers = (): [string, { permissionId?: string; decision?: string; message?: string }][] =>
  (call.mock.calls as unknown as [string, { permissionId?: string; decision?: string; message?: string }][]).filter((c) => c[0] === 'session.answerPermission');

describe('pending allow survives leaving the chat', () => {
  it('sends once after the card unmounts, and Undo sends nothing', async () => {
    const shown = render(<ConnContext.Provider value={conn}><PendingAllowToasts host /><PermissionCard sessionId="s1" p={perm('r1', 'safe')} /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.allow));
    expect(answers()).toEqual([]);
    expect(screen.getByTestId(APPROVAL_TEST_IDS.undo).textContent).toContain(allowingRow(5).line);
    shown.rerender(<ConnContext.Provider value={conn}><PendingAllowToasts host /></ConnContext.Provider>);
    expect(screen.getByTestId(APPROVAL_TEST_IDS.undo)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toHaveLength(1);
    expect(answers()[0]?.[1]).toMatchObject({ permissionId: 'r1', decision: 'allow' });
    fireEvent.click(screen.queryByTestId(APPROVAL_TEST_IDS.allow) ?? document.body);
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toHaveLength(1);
  });

  it('Undo and a lost Mac send nothing, and Run now sends once', async () => {
    render(<ConnContext.Provider value={conn}><PendingAllowHost /><PermissionCard sessionId="s1" p={perm('r1', 'safe')} /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.allow));
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.undoButton));
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.allow));
    act(() => { usePhone.setState({ conn: 'offline' }); });
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toEqual([]);
    act(() => { usePhone.setState({ conn: 'online' }); });
    // Ticket 1961: the dropped Allow says it did not go; nothing is sent until the person presses Try again.
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByTestId('answer-retry')); });
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toHaveLength(1);
  });
});

describe('one approval card and deny with a note', () => {
  it('drops the Needs you row and the high hint, and keeps Allow last', () => {
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={perm('r1', 'serious', 'Delete the build')} /></ConnContext.Provider>);
    expect(screen.queryByText(PHONE_REMOTE.app.needsYou ?? 'Needs you')).toBeNull();
    expect(screen.getByTestId('permission').textContent).not.toContain('always allow');
    // IDX-1256: the ask is the card's title; the reason is the quieter line under it.
    // IDX-1256 (desktop #1140): the title is the shared plain title of the command, not the agent's own words.
    expect(screen.getByTestId('permission').querySelector('h3')?.textContent).toBe(commandTitle(KNOWN.serious));
    expect(screen.getByTestId('risk-reason').className).toBe('approval-why');
    const deny = screen.getByTestId(APPROVAL_TEST_IDS.deny);
    const review = screen.getByTestId(APPROVAL_TEST_IDS.review);
    expect(deny.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('medium is one tap when the whole command is on the card (IDX-1343, owner 23 Nov)', async () => {
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={perm('r1', 'caution')} /></ConnContext.Provider>);
    await act(async () => { fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.allow)); });
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.confirm)).toBeNull();
    expect(answers().map((a) => a[1].decision)).toEqual(['allow']);
  });

  it('a note on Deny is the shared deny message', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={perm('r1', 'safe')} /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('deny-with-note'));
    await user.type(screen.getByTestId(APPROVAL_TEST_IDS.denyNote), 'use the other file');
    await user.click(screen.getByTestId('deny-note-send'));
    expect(answers()[0]?.[1]).toMatchObject({ decision: 'deny', message: denyNoteMessage('use the other file') });
  });
});

describe('W-07 deny with a note', () => {
  it('a plain press and release on Deny is one plain Deny, a long press never opens a note, and the note has its own button', async () => {
    vi.useFakeTimers();
    render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={perm('r1', 'safe')} /></ConnContext.Provider>);
    const deny = screen.getByTestId(APPROVAL_TEST_IDS.deny);
    fireEvent.pointerDown(deny);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(screen.queryByTestId('deny-note-sheet')).toBeNull();
    await act(async () => { fireEvent.click(deny); });
    expect(answers().map((a) => a[1].decision)).toEqual(['deny']);
    expect(answers()[0]?.[1].message).toBeUndefined();
    vi.useRealTimers();
  });
});

describe('Inbox', () => {
  const row = (id: string) => ({ session: session(id), project, item: { sessionId: id, projectId: 'p1', kind: 'permission' as const, since: 1, summary: 'Resize the hero images' } });

  it('the cut check reads the command, not a short description over a long command', () => {
    const long = `pnpm -r exec ${'--flag-number-one '.repeat(12)}`;
    const asked = { ...perm('a', 'caution'), description: 'Runs a script', input: { command: long } } as Permission;
    usePhone.setState({ conn: 'online', waiting: { a: asked }, loadedAt: 1 });
    render(<ConnContext.Provider value={conn}><NeedsCard row={row('a')} now={Date.now()} /></ConnContext.Provider>);
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.allow)).toBeNull();
    expect(screen.getByTestId('review')).toBeTruthy();
    expect(screen.getByTestId('needs-card').textContent).toContain('--flag-number-one');
  });

  it('offline keeps the chip and the command and disables the answer', () => {
    usePhone.setState({ conn: 'offline', waiting: { a: perm('a', 'safe') }, loadedAt: 1, fromCache: true });
    render(<ConnContext.Provider value={conn}><NeedsCard row={row('a')} now={Date.now()} /></ConnContext.Provider>);
    const card = screen.getByTestId('needs-card');
    expect(card.textContent).toContain(KNOWN.safe); // IDX-1241: the real command, not the description
    expect(card.querySelector('[data-testid="risk-pill"]')).toBeTruthy();
    // IDX-1256 (desktop #1140): the card names the command's plain title once, not the agent's own title.
    expect(card.textContent?.match(new RegExp(commandTitle(KNOWN.safe), 'g'))).toHaveLength(1);
    expect((screen.getByTestId(APPROVAL_TEST_IDS.allow) as HTMLButtonElement).disabled).toBe(true);
  });

  it('restores a cached request so an offline card is not the title twice', () => {
    usePhone.setState({ conn: 'online', waiting: { a: perm('a', 'safe') }, projects: [project], sessions: { a: session('a') }, attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [], loadedAt: Date.now() });
    keepLists({ projects: [project], sessions: [session('a')], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [] });
    usePhone.setState({ conn: 'connecting', loadedAt: null, waiting: {}, fromCache: false });
    expect(restoreLists()).toBe(true);
    expect(usePhone.getState().waiting.a?.description).toBe('run a');
  });

  it('unpaired hides the lists and the count', () => {
    setHome({ projects: [project], sessions: [session('a')], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [] });
    usePhone.setState({ conn: 'unpaired', waiting: { a: perm('a', 'safe') } });
    render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
    expect(screen.queryByTestId('needs-you')).toBeNull();
    expect(screen.queryByTestId('inbox-glance')).toBeNull();
    expect(screen.getByTestId('pair-again')).toBeTruthy();
    expect(screen.queryByTestId('open-settings')).toBeNull();
  });

  it('shows the waiting count once, as no section badge and no needs subtitle', () => {
    setHome({ projects: [project], sessions: [session('a'), session('b')], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }, { sessionId: 'b', projectId: 'p1', kind: 'permission', since: 2 }], profiles: [] });
    usePhone.setState({ conn: 'online', loadedAt: 1, fromCache: false, waiting: { a: perm('a', 'safe'), b: perm('b', 'caution') } });
    render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
    expect(document.querySelector('.count-needs')).toBeNull();
    expect(screen.queryByTestId('inbox-glance')).toBeNull();
  });

  it('Allow all low risk is one press, a list, and one Undo', async () => {
    setHome({ projects: [project], sessions: [session('a'), session('b'), session('c')], attention: ['a', 'b', 'c'].map((id, i) => ({ sessionId: id, projectId: 'p1', kind: 'permission' as const, since: i })), profiles: [] });
    usePhone.setState({ conn: 'online', loadedAt: 1, fromCache: false, waiting: { a: perm('a', 'safe', 'Alpha'), b: perm('b', 'safe', 'Beta'), c: perm('c', 'caution', 'Gamma') } });
    render(<ConnContext.Provider value={conn}><PendingAllowHost /><Home /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.allowAll));
    const list = screen.getByTestId('allow-undo-list').textContent ?? '';
    expect(list).toContain('Alpha');
    expect(list).toContain('Beta');
    expect(list).not.toContain('Gamma');
    fireEvent.click(screen.getByTestId(APPROVAL_TEST_IDS.undoButton));
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toEqual([]);
  });

  it('an empty Inbox is one centred line and no filled New chat', () => {
    setHome({ projects: [], sessions: [], attention: [], profiles: [] });
    usePhone.setState({ conn: 'online', loadedAt: 1, fromCache: false });
    useV2.setState({ on: true, checked: true });
    render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
    const empty = screen.getByTestId('nothing-needs-you');
    expect(empty.textContent).toBe(PHONE_REMOTE.app.nothingNeedsYou);
    expect(screen.getByTestId('start-chat')).toBeInTheDocument();
    expect(screen.getByTestId('v2-new-chat')).toBeInTheDocument();
    expect((empty.parentElement as HTMLElement).style.textAlign).toBe('center');
  });
});
