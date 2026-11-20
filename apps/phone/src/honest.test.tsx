import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_LOOK } from '@idx/tokens';
import type { Message, Permission, Project, Session } from '@idx/protocol/schemas';
import { App, ConnContext } from './app';
import type { Connection } from './connection';
import { PermissionCard } from './parts/PermissionCard';
import { HoldButton, resetPendingAllows } from './parts/Approve';
import { NeedsCard } from './parts/NeedsCard';
import { RichText } from './parts/rich';
import { ScreenBoundary } from './parts/ScreenBoundary';
import { filesFrom } from './screens/Changes';
import { workingLine } from './screens/Chat';
import { Home } from './screens/Home';
import { foldersFrom } from './screens/NewProject';
import { ProjectsScreen } from './screens/Projects';
import { NO_SAFETY, keepLists, restoreLists, setHome, usePhone } from './store';
import { useV2 } from './v2';

/** IDX-922: the phone web app never claims "nothing" before the Mac said so, shows risky commands whole, and one odd answer breaks one screen. */
const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy;
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, pinned: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: Date.now() - 60_000, pinned: false, archived: false, ...over } as Session);
const reset = (over: Partial<ReturnType<typeof usePhone.getState>> = {}) => usePhone.setState({
  conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, fromCache: false, lastOnlineAt: null, waiting: {}, ...over,
});
const conn = (call: (m: string, p: unknown) => unknown = () => ({})) => ({ call: vi.fn(async (m: string, p: unknown) => call(m, p)), retryNow: vi.fn() } as unknown as Connection);
const withConn = (node: React.ReactNode, c = conn()) => render(<ConnContext.Provider value={c}>{node}</ConnContext.Provider>);

afterEach(() => { resetPendingAllows(); cleanup(); vi.useRealTimers(); window.location.hash = ''; try { window.localStorage.clear(); } catch { /* none */ } reset(); useV2.setState({ on: false, checked: false }); });

describe('Inbox: only the Mac can say "nothing needs you"', () => {
  it('while connecting it shows a skeleton, never an empty state', () => {
    reset();
    withConn(<Home />);
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
    expect(screen.queryByText(A.nothingNeedsYou)).toBeNull();
    expect(screen.queryByText(A.noProjects)).toBeNull();
  });

  it('offline with nothing kept says the lists are not known, with Try now and when the Mac was last seen', async () => {
    const c = conn();
    reset({ conn: 'offline', lastOnlineAt: Date.now() - 4 * 60_000 });
    withConn(<Home />, c);
    expect(screen.getByTestId('lists-unknown').textContent).toBe(W.mac.unknown);
    expect(screen.getByTestId('mac-card').textContent).toContain(W.mac.offline);
    expect(screen.getByTestId('mac-card').textContent).toContain('Last seen');
    expect(screen.queryByText(A.nothingNeedsYou)).toBeNull();
    await userEvent.click(screen.getByTestId('mac-retry'));
    expect(c.retryNow).toHaveBeenCalled();
  });

  it('unpaired says so with Pair again and no lists', () => {
    reset({ conn: 'unpaired' });
    withConn(<Home />);
    expect(screen.getByTestId('mac-card').getAttribute('data-state')).toBe('unpaired');
    expect(screen.getByTestId('pair-again').getAttribute('href')).toBe('/pair');
    expect(screen.queryByTestId('needs-you')).toBeNull();
  });

  it('online with the Mac\'s answer: an empty Needs you is "nothing"', () => {
    reset({ conn: 'online' });
    setHome({ projects: [project], sessions: [], attention: [], profiles: [] });
    withConn(<Home />);
    expect(screen.getByTestId('nothing-needs-you').textContent).toBe(A.nothingNeedsYou);
  });

  it('lists kept from an earlier visit show while offline, with their time, and empty groups stay unsaid', () => {
    keepLists({ projects: [project], sessions: [session('a', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [] }, Date.now() - 12 * 60_000);
    reset({ conn: 'offline' });
    expect(restoreLists()).toBe(true);
    expect(usePhone.getState().fromCache).toBe(true);
    withConn(<Home />);
    expect(screen.getByTestId('needs-you').textContent).toContain('Chat a');
    expect(screen.getByTestId('lists-as-of')).toBeInTheDocument();
    expect(screen.queryByText(W.doneEmpty)).toBeNull();
  });

  it('kept lists that are too old, malformed or from the future are ignored; lists already read are never overwritten', () => {
    const lists = { projects: [project], sessions: [session('a')], attention: [], profiles: [] };
    keepLists(lists, Date.now() - PHONE_WEB.cache.maxAgeMs - 1);
    reset();
    expect(restoreLists()).toBe(false);
    window.localStorage.setItem(PHONE_WEB.cache.key, '{"at":1,"projects":"x"}');
    expect(restoreLists()).toBe(false);
    keepLists(lists, Date.now() + 60_000);
    expect(restoreLists()).toBe(false);
    keepLists(lists);
    reset({ loadedAt: 5 });
    expect(restoreLists()).toBe(false);
  });

  it('Projects lists each project with what needs you in words, and says nothing before the Mac answers', () => {
    reset({ conn: 'connecting' });
    const { unmount } = withConn(<ProjectsScreen />);
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
    unmount();
    reset({ conn: 'online' });
    setHome({ projects: [project], sessions: [session('a', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [] });
    withConn(<ProjectsScreen />);
    expect(screen.getByTestId('projects').textContent).toContain(W.projectFacts.needs(1));
  });
});

describe('approval card: the whole command, the risk in words, a slower Allow as the risk grows', () => {
  beforeEach(() => reset({ conn: 'online' }));
  const perm = (over: Partial<Permission>): Permission => ({ id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'git reset --hard origin/main && rm -rf ./build ./dist' }, allowAlways: true, ...over } as Permission);

  it('high risk: red "High risk", the reason, no Allow or Always allow on the card; Review opens a sheet whose Allow must be held', async () => {
    const c = conn();
    withConn(<PermissionCard sessionId="s1" p={perm({ risk: { level: 'serious', reason: 'Deletes ./build' } } as Partial<Permission>)} />, c);
    expect(screen.getByTestId('permission').getAttribute('data-risk')).toBe('high');
    expect(screen.getByTestId('risk-pill').textContent).toBe(PHONE_CHAT_V2.copy.labelHigh);
    expect(screen.getByTestId('command').textContent).toBe('git reset --hard origin/main && rm -rf ./build ./dist');
    expect(screen.queryByTestId('always')).toBeNull();
    expect(screen.queryByTestId('allow')).toBeNull();
    await userEvent.click(screen.getByTestId('review'));
    expect(screen.getByTestId('allow-confirm-send').textContent).toBe(W.approval.hold);
    // A tap is not a hold: nothing is sent.
    await userEvent.click(screen.getByTestId('allow-confirm-send'));
    expect(c.call).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector('[data-kit="sheet-backdrop"]')!);
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(c.call).not.toHaveBeenCalled();
  });

  it('a Bypass-held request is treated as high risk', () => {
    withConn(<PermissionCard sessionId="s1" p={perm({ held: { reason: 'pushes to main', label: 'Push', key: 'push' } } as Partial<Permission>)} />);
    expect(screen.getByTestId('permission').getAttribute('data-risk')).toBe('high');
    expect(screen.getByTestId('held')).toBeInTheDocument();
  });

  it('low risk: Allow waits on Undo; Undo sends nothing, and letting it run sends once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = conn();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    withConn(<PermissionCard sessionId="s1" p={perm({ input: { command: 'ls' }, risk: { level: 'safe', reason: 'Reads only' } } as Partial<Permission>)} />, c);
    await user.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-undo').textContent).toContain(PHONE_V2.copy.undoAllow);
    await user.click(screen.getByTestId('allow-undo-btn'));
    act(() => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs + 100); });
    expect(c.call).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('allow'));
    act(() => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs + 100); });
    await waitFor(() => expect(c.call).toHaveBeenCalledTimes(1));
    expect(c.call).toHaveBeenCalledWith('session.answerPermission', { id: 's1', permissionId: 'r1', decision: 'allow' });
  });

  it('Deny is always one tap', async () => {
    const c = conn();
    withConn(<PermissionCard sessionId="s1" p={perm({ risk: { level: 'serious', reason: 'x' } } as Partial<Permission>)} />, c);
    await userEvent.click(screen.getByTestId('deny'));
    expect(c.call).toHaveBeenCalledWith('session.answerPermission', { id: 's1', permissionId: 'r1', decision: 'deny' });
  });

  it('a very long command folds on the card behind Show the whole command; the sheet always shows all of it', async () => {
    const long = `git push origin ${'y'.repeat(400)}`;
    withConn(<PermissionCard sessionId="s1" p={perm({ input: { command: long }, risk: { level: 'caution', reason: 'x' } } as Partial<Permission>)} />);
    expect(screen.getByTestId('command').className).toContain('cmd-folded');
    await userEvent.click(screen.getByTestId('command-all'));
    expect(screen.getByTestId('command').className).not.toContain('cmd-folded');
    await userEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm-command').textContent).toBe(long);
  });
});

describe('Inbox cards answer where you are (the iPhone app\'s card)', () => {
  const row = (kind: 'permission' | 'question' | 'error' = 'permission') => ({ session: session('a', { status: 'needs_you' }), project, item: { sessionId: 'a', projectId: 'p1', kind, since: Date.now() - 60_000 } });
  const perm = (over: Partial<Permission>): Permission => ({ id: 'r1', sessionId: 'a', tool: 'Bash', ts: 1, title: 'Run the tests', input: { command: 'pnpm test' }, ...over } as Permission);

  it('medium risk: the command, Later · Deny · Allow; Allow asks once more with the whole command; Later snoozes until it replies', async () => {
    const c = conn();
    reset({ conn: 'online', waiting: { a: perm({ input: { command: 'git push origin feat/resize' }, risk: { level: 'caution', reason: 'Runs a script' } } as Partial<Permission>) } });
    withConn(<NeedsCard row={row()} now={Date.now()} />, c);
    expect(screen.getByTestId('risk-pill').textContent).toBe(PHONE_CHAT_V2.copy.labelMedium);
    await userEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm-command').textContent).toBe('git push origin feat/resize');
    await userEvent.click(document.querySelector('[data-kit="sheet-backdrop"]')!);
    const card = screen.getByTestId('needs-card');
    fireEvent.pointerDown(card, { clientX: 10 });
    fireEvent.pointerUp(card, { clientX: 80 });
    await userEvent.click(screen.getByTestId('later'));
    expect(c.call).toHaveBeenCalledWith('snooze.set', { sessionId: 'a', wakeAt: null });
    expect(c.call).not.toHaveBeenCalledWith('session.answerPermission', expect.anything());
  });

  it('high risk: Review (never Allow) opens the chat, with the serious hint', async () => {
    reset({ conn: 'online', waiting: { a: perm({ input: { command: 'rm -rf ~/Documents/notes' }, risk: { level: 'serious', reason: 'Deletes files' } } as Partial<Permission>) } });
    withConn(<NeedsCard row={row()} now={Date.now()} />);
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.getByTestId('risk-pill').textContent).toBe(PHONE_CHAT_V2.copy.labelHigh);
    expect(screen.queryByText('Deletes files')).toBeNull();
    expect(screen.queryByText(W.needs.seriousHint)).toBeNull();
    await userEvent.click(screen.getByTestId('review'));
    expect(window.location.hash).toBe('#/c/a');
  });

  it('a question says Answer and a stopped chat says Open (no Later)', () => {
    reset({ conn: 'online', waiting: { a: perm({ isQuestion: true, tool: 'AskUserQuestion' }) } });
    const { unmount } = withConn(<NeedsCard row={row('question')} now={Date.now()} />);
    expect(screen.getByTestId('open').textContent).toBe(W.needs.answer);
    unmount();
    reset({ conn: 'online' });
    withConn(<NeedsCard row={row('error')} now={Date.now()} />);
    expect(screen.getByTestId('open').textContent).toBe(W.needs.open);
    expect(screen.queryByTestId('later')).toBeNull();
  });

  it('Hold to allow sends only after the hold time; letting go early sends nothing', () => {
    vi.useFakeTimers();
    const done = vi.fn();
    render(<HoldButton label="Hold" testId="h" onDone={done} />);
    const b = screen.getByTestId('h');
    fireEvent.pointerDown(b);
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs - 200); });
    fireEvent.pointerUp(b);
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs); });
    expect(done).not.toHaveBeenCalled();
    fireEvent.pointerDown(b);
    act(() => { vi.advanceTimersByTime(PHONE_WEB.holdMs + 10); });
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('one odd answer breaks one screen, with a way out', () => {
  it('a screen that throws shows the error card and Try again draws it again', async () => {
    let fail = true;
    const Boom = () => { if (fail) throw new Error('bad shape'); return <p>fine</p>; };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<ScreenBoundary><Boom /></ScreenBoundary>);
    expect(screen.getByTestId('screen-error').textContent).toContain(W.screenError.title);
    fail = false;
    await userEvent.click(screen.getByTestId('screen-retry'));
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('a diff or folder answer of the wrong shape reads as "could not load", never a crash', () => {
    expect(filesFrom({ nope: 1 })).toBeNull();
    expect(filesFrom([{ path: 'a.ts', patch: '', add: '3' }, { bad: true }])).toEqual([{ path: 'a.ts', patch: '', add: 3, del: 0 }]);
    expect(foldersFrom('x')).toBeNull();
    expect(foldersFrom([{ path: '/a', name: 'a' }, 7])).toEqual([{ path: '/a', name: 'a', parent: '' }]);
  });
});

describe('chat: live work, long output and code', () => {
  it('a running turn says how long and its last step', () => {
    const now = 10 * 60_000;
    const m: Message[] = [
      { id: 'u', sessionId: 's', role: 'user', ts: now - 3 * 60_000, parts: [{ type: 'text', text: 'go' }] },
      { id: 'a', sessionId: 's', role: 'assistant', ts: now - 60_000, parts: [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'src/Usage.tsx' } }] },
    ] as Message[];
    expect(workingLine(m, now)).toBe('Working · 1 step · 3m 00s');
    // IDX-1185 PH-41: "quiet" is said only after 60 s without output.
    expect(workingLine(m, now, now - 40_000)).toBe('Working · 1 step · 3m 00s');
    expect(workingLine(m, now, now - 60_000)).toBe('Working · 1 step · 3m 00s · quiet 1m 00s');
    expect(workingLine([], now)).toBe(A.working);
  });

  it('a long code block opens at its first lines with Show more; Copy-able text stays whole', async () => {
    const text = ['```ts', ...Array.from({ length: 300 }, (_, i) => `line ${i}`), '```'].join('\n');
    render(<RichText text={text} />);
    const code = screen.getByTestId('code-block');
    expect(code.querySelector('pre')!.textContent!.split('\n')).toHaveLength(PHONE_CHAT_V2.diffMaxLines);
    await userEvent.click(screen.getByTestId('code-more'));
    expect(code.querySelector('pre')!.textContent!.split('\n')).toHaveLength(300);
  });
});

describe('app shell', () => {
  it('a tab shows the labelled tab bar with the Needs-you count; a pushed screen has none', async () => {
    reset({ conn: 'online' });
    setHome({ projects: [project], sessions: [session('a', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }], profiles: [] });
    const c = { ...conn(), start: vi.fn(), stop: vi.fn(), resume: vi.fn(), on: () => () => undefined, onState: () => () => undefined, onOnline: () => () => undefined } as unknown as Connection;
    render(<App conn={c} />);
    expect(screen.getByTestId('tab-home').getAttribute('aria-label')).toBe(`${W.tabs.inbox}, 1`);
    expect(screen.queryByTestId('tab-usage')).toBeNull();
    expect(screen.getByTestId('tab-projects')).toBeInTheDocument();
    expect(screen.getByTestId('open-settings').getAttribute('href')).toBe('#/settings');
    act(() => { window.location.hash = '#/c/a'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await waitFor(() => expect(screen.queryByTestId('tabbar')).toBeNull());
  });
});

describe('tablet shell (768 and up): list beside the open chat', () => {
  const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
  afterEach(() => setWidth(390));
  const shell = () => {
    reset({ conn: 'online' });
    setHome({ projects: [project], sessions: [session('a', { status: 'needs_you' }), session('b', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 1 }, { sessionId: 'b', projectId: 'p1', kind: 'permission', since: 2 }], profiles: [] });
    const c = { ...conn(), start: vi.fn(), stop: vi.fn(), resume: vi.fn(), on: () => () => undefined, onState: () => () => undefined, onOnline: () => () => undefined } as unknown as Connection;
    render(<App conn={c} />);
  };
  it('keeps the rail with Inbox marked beside a pushed chat; the list is named Inbox; the open chat is marked in the list', async () => {
    setWidth(1024);
    shell();
    act(() => { window.location.hash = '#/c/a'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await waitFor(() => expect(screen.getByTestId('tabbar')).toBeInTheDocument());
    expect(screen.getByTestId('tab-home').getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('.tablet-list')!.getAttribute('aria-label')).toBe(W.tabs.inbox);
    const marked = document.querySelectorAll('.tablet-list [aria-current="true"]');
    expect(marked).toHaveLength(1);
  });
  it('on Usage or Settings no rail tab claims to be current', async () => {
    setWidth(1024);
    shell();
    act(() => { window.location.hash = '#/settings'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await waitFor(() => expect(screen.getByTestId('tabbar')).toBeInTheDocument());
    expect(document.querySelectorAll('.tabbar [aria-current="page"]')).toHaveLength(0);
  });
  it('an empty detail pane says what to do, centred, and the list never cuts a command', () => {
    setWidth(1024);
    shell();
    expect(screen.getByTestId('tablet-pick').textContent).toContain('Inbox');
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\.tablet-list \.cmd-compact \{[^}]*-webkit-line-clamp: unset !important/);
  });
});

describe('the shared phone look in the stylesheet', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
  it('badges use the shared tinted roles (never white on amber) and the main button is ink', () => {
    expect(css).toMatch(/\.count-needs \{[^}]*background: var\(--idx-phone-attn-fill\); color: var\(--idx-phone-on-attn\)/);
    expect(css).toMatch(new RegExp(`\\.pill-high \\{[^}]*background: var\\(--idx-${PHONE_LOOK.danger.fill}\\); color: var\\(--idx-${PHONE_LOOK.danger.text}\\)`));
    expect(css).toMatch(new RegExp(`\\.btn-primary \\{[^}]*background: var\\(--idx-${PHONE_LOOK.accent.fill}\\); color: var\\(--idx-${PHONE_LOOK.accent.text}\\)`));
    expect(css).not.toMatch(/background: var\(--idx-attn-needs\); color: var\(--idx-attn-needs-foreground\)/);
  });
  it('a command breaks at spaces first (a flag is never split from its dashes), and the decision card has one padding, not two', () => {
    expect(css).toMatch(/\.cmd-text \{[^}]*overflow-wrap: break-word; word-break: normal/);
    expect(css).not.toMatch(/\.cmd-text \{[^}]*overflow-wrap: anywhere/);
    expect(css).toMatch(/\.dock-card\.dock-flow \{ padding-inline: 0; \}/);
    expect(css).not.toMatch(/docks above the message box/);
  });
  it('every button-like control is at least the 44 px touch size, and code and commands wrap', () => {
    for (const sel of ['.btn', '.chip', '.icon-btn, .chip-btn']) expect(css).toMatch(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*min-height: var\\(--touch\\)`));
    expect(css).not.toMatch(/\.btn-small \{[^}]*min-height: calc/);
    expect(css).toMatch(/\.cmd-text \{[^}]*white-space: pre-wrap/);
    expect(css).toMatch(/\.rich \.md-code pre \{[^}]*white-space: pre-wrap/);
  });
});
