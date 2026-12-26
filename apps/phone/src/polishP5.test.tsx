import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Attention, Message, Permission, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import { setBadge } from './alerts';
import type { Connection } from './connection';
import { Home } from './screens/Home';
import { ChatScreen, QUIET_AFTER_MS, turnSteps, workingLine } from './screens/Chat';
import { TabBar } from './parts/TabBar';
import { numberLines } from './screens/Changes';
import { BrandIcon, elapsed, resolvedPhoneTheme, shortModel } from './parts/ui';
import { useV2 } from './v2';
import { NO_SAFETY, setHome, usePhone } from './store';

/** IDX-1180 (polish P5): the phone web app's Inbox shows every waiting request most urgent first, a chat docks its request above the message box, a running chat has a live line, a diff has numbers, marks are one colour. */
const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'needs_you', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false, ...over,
} as Session);
const att = (sessionId: string, since: number): Attention => ({ sessionId, projectId: 'p1', kind: 'permission', since });
const KNOWN: Record<'safe' | 'caution' | 'serious', string> = { safe: 'pnpm test', caution: 'pnpm install', serious: 'git reset --hard' };
const perm = (id: string, sid: string, level: 'safe' | 'caution' | 'serious' | null, over: Partial<Permission> = {}): Permission =>
  ({ id, sessionId: sid, ts: 1, tool: 'Bash', title: `Ask ${id}`, input: { command: level ? KNOWN[level] : 'pnpm test' }, description: `run ${id}`, ...(level ? { risk: { level, reason: `Why ${id}` } } : {}), isQuestion: false, allowAlways: true, ...over } as unknown as Permission);
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const withConn = (ui: React.ReactElement) => render(<ConnContext.Provider value={conn}>{ui}</ConnContext.Provider>);

afterEach(() => { cleanup(); window.location.hash = ''; usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} }); });

describe('Inbox: every waiting request, most urgent first', () => {
  const seed = () => {
    setHome({ projects: [project], sessions: [session('a'), session('b'), session('c'), session('d'), session('e'), session('f')], attention: [att('a', 1), att('b', 2), att('c', 3), att('d', 4), att('e', 5), att('f', 6)], profiles: [] }, now);
    usePhone.setState({
      conn: 'online', loadedAt: now, fromCache: false,
      waiting: {
        a: perm('a', 'a', 'safe'), b: perm('b', 'b', 'caution'), c: perm('c', 'c', 'serious'),
        d: perm('d', 'd', null, { isQuestion: true, tool: 'AskUserQuestion', title: 'Which crop?', input: { questions: [{ question: 'Which crop should I use?', options: [{ label: 'Centre', description: 'Always the middle' }, { label: 'Face aware' }, { label: 'Top' }, { label: 'Left' }], multiSelect: false }] } }),
        e: perm('e', 'e', 'safe'), f: perm('f', 'f', 'caution'),
      },
    });
  };
  it('shows all six cards (no "5 more waiting"), with Deny then the primary button and no Later until a swipe', () => {
    seed();
    withConn(<Home />);
    const cards = screen.getAllByTestId('needs-card');
    expect(cards).toHaveLength(6);
    expect(screen.queryByTestId('needs-more')).toBeNull();
    expect(screen.queryByTestId('later')).toBeNull();
    for (const c of cards) {
      const buttons = [...c.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'));
      expect(buttons[buttons.length - 1]).toMatch(/^(allow|review|open)$/);
      if (buttons.includes('deny')) expect(buttons[buttons.length - 2]).toBe('deny');
    }
  });
  it('puts the request that waits longest first, whatever its risk, as the Mac does', () => {
    seed();
    withConn(<Home />);
    const order = screen.getAllByTestId('needs-card').map((c) => c.getAttribute('data-risk'));
    expect(order).toEqual(['low', 'medium', 'high', 'question', 'low', 'medium']);
  });
  it('a question card says the question and its first three options, and counts the rest', () => {
    seed();
    withConn(<Home />);
    // IDX-1592: with several waiting a row is compact; a tap opens the full card.
    fireEvent.click(within(screen.getAllByTestId('needs-card').find((c) => c.getAttribute('data-risk') === 'question')!).getByTestId('needs-expand'));
    const q = screen.getAllByTestId('needs-card').find((c) => c.getAttribute('data-risk') === 'question')!;
    expect(within(q).getByText('Which crop should I use?')).toBeInTheDocument();
    const options = within(q).getByTestId('needs-options');
    expect(options.textContent).toContain('Centre');
    expect(options.textContent).toContain('Face aware');
    expect(options.textContent).toContain('Top');
    expect(options.textContent).toContain('+1 more');
    expect(within(q).getByTestId('open')).toHaveTextContent('Answer');
  });
  it('a request card does not print the chat name next to the request, and shows the command on one line', () => {
    seed();
    withConn(<Home />);
    fireEvent.click(within(screen.getAllByTestId('needs-card').find((x) => x.getAttribute('data-risk') === 'high')!).getByTestId('needs-expand'));
    const c = screen.getAllByTestId('needs-card').find((x) => x.getAttribute('data-risk') === 'high')!;
    expect(c.textContent).not.toContain('Chat c');
    // A serious card says why in words, above the command (the owner's rule).
    const text = c.textContent ?? '';
    expect(text.indexOf('Why c')).toBeGreaterThan(-1);
    // IDX-1241: the card shows the real command (from the input), never only the description.
    expect(text.indexOf('Why c')).toBeLessThan(text.indexOf(KNOWN.serious));
  });
  it('one waiting request docks its buttons (solo)', () => {
    setHome({ projects: [project], sessions: [session('a')], attention: [att('a', 1)], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false, waiting: { a: perm('a', 'a', 'caution') } });
    withConn(<Home />);
    expect(document.querySelector('.cards-solo .actions-row')).not.toBeNull();
  });
});

describe('Working rows and unread flags', () => {
  it('a working chat shows the loader (not a dot), a display model name and no word "Working" in its row', () => {
    setHome({ projects: [project], sessions: [session('w', { status: 'working', model: 'claude-sonnet-4-5-20250929', lastEventAt: now - 40_000, preview: 'Reading the schema' })], attention: [], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    withConn(<Home />);
    const row = screen.getByTestId('running').querySelector('li')!;
    expect(row.querySelector('[data-testid="loader"]')).not.toBeNull();
    expect(row.querySelector('.dot-working')).toBeNull();
    expect(row.textContent).toContain('Sonnet 4.5');
    expect(row.textContent).not.toContain('claude-sonnet');
    expect(row.textContent).not.toMatch(/Working/);
  });
  it('an unread done chat has its flag at the right edge, after the text, not a dot before it', () => {
    setHome({ projects: [project], sessions: [session('u', { status: 'idle' })], attention: [{ sessionId: 'u', projectId: 'p1', kind: 'done', since: now - 120_000 } as Attention], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    withConn(<Home />);
    const row = screen.getByTestId('done-row');
    expect(row.querySelector('.row-dot')).toBeNull();
    expect(row.querySelector('.row-flag')).toBeNull();
    expect(row.querySelector('[data-testid="chat-unread"]')?.textContent).toBe('New reply');
  });
});

describe('model names, clocks and marks', () => {
  it('a model id is shown as a name a person reads', () => {
    expect(shortModel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(shortModel('gemini-2.5-pro')).toBe('Gemini 2.5 Pro');
    expect(shortModel('claude-sonnet')).toBe('Sonnet');
    expect(shortModel(undefined)).toBeNull();
  });
  it('elapsed time has one form: 42s, 4m 07s, 16m, 1h 05m, 2d 3h', () => {
    expect(elapsed(42_000)).toBe('42s');
    expect(elapsed(247_000)).toBe('4m 07s');
    expect(elapsed(16 * 60_000)).toBe('16m');
    expect(elapsed(65 * 60_000)).toBe('1h 05m');
    expect(elapsed((2 * 24 + 3) * 3_600_000)).toBe('2d 3h');
  });
  it('a CLI mark uses the vendor colours when they clear 3:1, and still names the company', () => {
    const { container } = render(<BrandIcon id="gemini" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-brand-icon')).toBe('gemini');
    expect(svg.getAttribute('data-brand-tone')).toBe('colour');
    expect(svg.querySelector('linearGradient, [fill="#3186FF"]')).not.toBeNull();
  });

  it('System theme checks the brand colour against the phone scheme, not a dark window', () => {
    expect(resolvedPhoneTheme('system', 'light')).toBe('light');
    expect(resolvedPhoneTheme('dark', 'light')).toBe('dark');
    const mq = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined };
    vi.stubGlobal('matchMedia', () => mq);
    document.documentElement.removeAttribute('data-theme');
    useV2.setState({ theme: 'system' });
    const { container, unmount } = render(<BrandIcon id="claude" />);
    // Claude's orange misses 3:1 on the light window and clears it on dark.
    expect(container.querySelector('svg')!.getAttribute('data-brand-tone')).toBe('mono');
    unmount();
    useV2.setState({ theme: 'dark' });
    const dark = render(<BrandIcon id="claude" />);
    expect(dark.container.querySelector('svg')!.getAttribute('data-brand-tone')).toBe('colour');
    vi.unstubAllGlobals();
  });
});

describe('the live line', () => {
  const msgs = (lastAt: number): Message[] => [
    { id: 'u', sessionId: 's', role: 'user', ts: now - 247_000, parts: [{ type: 'text', text: 'go' }] },
    { id: 'a', sessionId: 's', role: 'assistant', ts: lastAt, parts: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/a.ts' } }, { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'pnpm test' } }] },
  ] as Message[];
  it('names the step, the elapsed time and (only after 30 s of quiet) how long it was quiet, joined with single " · "', () => {
    expect(workingLine(msgs(now - 5_000), now, now - 5_000)).toBe('Working · 2 steps · 4m 07s');
    expect(workingLine(msgs(now - 5_000), now, now - QUIET_AFTER_MS)).toBe('Working · 2 steps · 4m 07s · quiet 1m 00s');
    expect(workingLine(msgs(now - 5_000), now)).not.toMatch(/ {2}/);
  });
  it('lists the turn\'s steps on demand', () => {
    expect(turnSteps(msgs(now - 5_000)).map((x) => x.title)).toEqual(['Read a.ts', 'Ran pnpm test']);
  });
  it('a queued follow-up sits after the live step', () => {
    const s = session('r', { status: 'working' });
    const queued = { id: 'q', sessionId: 'r', role: 'user', ts: now, queued: true, parts: [{ type: 'text', text: 'Also update the OG image' }] } as Message;
    const prior = msgs(now - 5_000);
    usePhone.setState({ conn: 'online', projects: [project], sessions: { r: s }, attention: [], profiles: [], chats: { r: { messages: [...prior, queued], pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
    withConn(<ChatScreen id="r" />);
    const live = screen.getByTestId('working');
    const next = screen.getByTestId('will-send-next');
    expect(live.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('work-fold')).toBeNull();
    expect(live.textContent).toContain('2 steps');
    expect(next.textContent).toContain('Also update the OG image');
  });
  it('a running chat renders the line and its step list behind a tap', () => {
    const s = session('r', { status: 'working' });
    usePhone.setState({ conn: 'online', projects: [project], sessions: { r: s }, attention: [], profiles: [], chats: { r: { messages: msgs(now - 5_000), pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
    withConn(<ChatScreen id="r" />);
    expect(screen.getByTestId('working')).toHaveTextContent('Working · 2 steps');
    expect(screen.getByTestId('live-steps').textContent).toContain('Running pnpm test');
    expect(screen.getByTestId('live-steps').querySelectorAll('li')).toHaveLength(2);
  });
});

describe('a waiting request flows in the thread', () => {
  it('sits in the scrolling thread, before the message box', () => {
    const s = session('r', { status: 'needs_you' });
    usePhone.setState({ conn: 'online', projects: [project], sessions: { r: s }, attention: [att('r', 1)], profiles: [], chats: { r: { messages: [], pending: [perm('x', 'r', 'caution')], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
    withConn(<ChatScreen id="r" />);
    const dock = screen.getByTestId('approval-dock');
    expect(screen.getByTestId('thread').contains(dock)).toBe(true);
    const composer = screen.getByTestId('composer').closest('form')!;
    expect(dock.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dock).getByTestId('allow')).toBeInTheDocument();
    expect(screen.getByTestId('approval-context').textContent).toMatch(/Asked .+ · Your Mac/);
    expect(screen.getByTestId('approval-context').textContent).not.toMatch(/Waiting/);
    // IDX-1256: the relative time already ends in "ago"; the line never says it twice.
    expect(screen.getByTestId('approval-context').textContent).not.toMatch(/ago ago/);
    expect(screen.getByTestId('reply-instead')).toBeInTheDocument();
    expect(screen.getByTestId('composer').closest('form')).toHaveAttribute('hidden');
  });
});

describe('diff line numbers', () => {
  it('numbers lines from the hunk header: context and added by their new number, deleted by their old one', () => {
    const rows = numberLines(['@@ -10,3 +20,4 @@', ' keep', '-gone', '+new a', '+new b']);
    expect(rows.map((r) => [r.kind, r.no, r.oldNo, r.newNo])).toEqual([['hunk', null, null, null], ['ctx', 20, 10, 20], ['del', 11, 11, null], ['add', 21, null, 21], ['add', 22, null, 22]]);
    expect(rows[0]!.text).toBe('Lines 20-23');
  });
  it('a line with no header before it carries no number rather than a wrong one', () => {
    expect(numberLines(['+x', ' y']).map((r) => r.no)).toEqual([null, null]);
  });
});

describe('delivery and queue edits tell the truth', () => {
  const seedChat = (messages: Message[]) => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { r: session('r', { status: 'idle' }) }, attention: [], profiles: [], chats: { r: { messages, pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  };
  it('history older than this visit carries no "Sent" label', () => {
    seedChat([{ id: 'u', sessionId: 'r', role: 'user', ts: now - 3_600_000, parts: [{ type: 'text', text: 'old one' }] } as Message]);
    withConn(<ChatScreen id="r" />);
    expect(screen.queryByTestId('msg-delivery')).toBeNull();
  });
  it('editing a queued message the agent already took keeps it queued, says so and leaves the box empty', async () => {
    const failing = { call: vi.fn(async (m: string) => { if (m === 'session.cancelQueued') throw new Error('gone'); return m === 'session.messages' ? { messages: [{ id: 'q', sessionId: 'r', role: 'user', ts: now, queued: true, parts: [{ type: 'text', text: 'Also update the OG image' }] }], pendingPermissions: [] } : {}; }), retryNow: vi.fn() } as unknown as Connection;
    seedChat([{ id: 'q', sessionId: 'r', role: 'user', ts: now, queued: true, parts: [{ type: 'text', text: 'Also update the OG image' }] } as Message]);
    render(<ConnContext.Provider value={failing}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('queue-edit'));
    await screen.findByRole('alert');
    expect(screen.getByTestId('will-send-next')).toBeTruthy();
    expect((screen.getByTestId('composer') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('queue Edit against the real host answers', () => {
  const queuedMsg = { id: 'q', sessionId: 'r', role: 'user', ts: now, queued: true, parts: [{ type: 'text', text: 'Also update the OG image' }] } as Message;
  const seed = () => usePhone.setState({ conn: 'online', projects: [project], sessions: { r: session('r', { status: 'idle' }) }, attention: [], profiles: [], chats: { r: { messages: [queuedMsg], pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  const hostSays = (answer: { cancelled: boolean }) => ({ call: vi.fn(async (m: string) => (m === 'session.cancelQueued' ? answer : m === 'session.messages' ? { messages: [queuedMsg], pendingPermissions: [] } : {})), retryNow: vi.fn() }) as unknown as Connection;
  it('{cancelled:false} (the agent already read it) keeps the row, says so and puts nothing in the box', async () => {
    seed();
    const c = hostSays({ cancelled: false });
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('queue-edit'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Already sent/);
    expect((screen.getByTestId('composer') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByTestId('will-send-next')).toBeTruthy();
  });
  it('{cancelled:true} moves the text into the box and keeps a half-typed reply above it', async () => {
    seed();
    const c = hostSays({ cancelled: true });
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.change(screen.getByTestId('composer'), { target: { value: 'Half a thought' } });
    fireEvent.click(screen.getByTestId('queue-edit'));
    await vi.waitFor(() => expect((screen.getByTestId('composer') as HTMLTextAreaElement).value).toBe('Half a thought\nAlso update the OG image'));
    expect(c.call).toHaveBeenCalledWith('session.cancelQueued', { id: 'r', messageId: 'q' });
  });
  it('both buttons are off while the take-back is in flight, so a double tap makes one call', async () => {
    seed();
    let release!: (v: { cancelled: boolean }) => void;
    const c = { call: vi.fn(() => new Promise((res) => { release = res as typeof release; })), retryNow: vi.fn() } as unknown as Connection;
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('queue-edit'));
    await vi.waitFor(() => expect((screen.getByTestId('queue-remove') as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByTestId('queue-edit'));
    expect((c.call as ReturnType<typeof vi.fn>).mock.calls.filter((x) => x[0] === 'session.cancelQueued')).toHaveLength(1);
    release({ cancelled: true });
  });
});

describe('delivery label and Not sent', () => {
  const user = (id: string, text: string): Message => ({ id, sessionId: 'r', role: 'user', ts: now, parts: [{ type: 'text', text }] } as Message);
  const seed = (messages: Message[]) => usePhone.setState({ conn: 'online', projects: [project], sessions: { r: session('r', { status: 'idle' }) }, attention: [], profiles: [], chats: { r: { messages, pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  it('only the message the host acknowledged says Sent, whatever the Mac clock says', async () => {
    seed([user('old', 'earlier'), user('new', 'just now')]);
    const c = { call: vi.fn(async (m: string) => (m === 'session.send' ? { messageId: 'new' } : m === 'session.messages' ? { messages: [user('old', 'earlier'), user('new', 'just now')], pendingPermissions: [] } : {})), retryNow: vi.fn() } as unknown as Connection;
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.change(screen.getByTestId('composer'), { target: { value: 'just now' } });
    fireEvent.submit(screen.getByTestId('composer').closest('form')!);
    await vi.waitFor(() => expect(screen.getAllByTestId('msg-delivery')).toHaveLength(1));
    expect(within(screen.getAllByTestId('msg-user')[1]!.parentElement ?? document.body).getByTestId('msg-delivery').textContent).toBe('Sent');
  });
  it('a failed send says Not sent with Try again, which resends the same text', async () => {
    seed([]);
    let fail = true;
    const c = { call: vi.fn(async (m: string) => { if (m === 'session.send') { if (fail) throw new Error('boom'); return { messageId: 'x' }; } return m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}; }), retryNow: vi.fn() } as unknown as Connection;
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.change(screen.getByTestId('composer'), { target: { value: 'ship it' } });
    fireEvent.submit(screen.getByTestId('composer').closest('form')!);
    const state = await screen.findByTestId('send-state');
    await vi.waitFor(() => expect(state.textContent).toMatch(/Not sent/));
    fail = false;
    fireEvent.click(within(state).getByTestId('send-retry'));
    await vi.waitFor(() => expect(screen.queryByTestId('send-state')).toBeNull());
    expect((c.call as ReturnType<typeof vi.fn>).mock.calls.filter((x) => x[0] === 'session.send')).toHaveLength(2);
    expect((screen.getByTestId('composer') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('the Inbox tab badge', () => {
  it('the page title counts what needs you and keeps the name from the page', () => {
    document.title = 'Name';
    setBadge(2);
    expect(document.title).toBe('(2) Name');
    setBadge(0);
    expect(document.title).toBe('Name');
  });
  it('counts only chats that need you; an unread finished reply adds nothing', () => {
    usePhone.setState({ projects: [project], sessions: { d: session('d', { status: 'idle' }) }, attention: [{ sessionId: 'd', projectId: 'p1', kind: 'done', since: 1 } as Attention], profiles: [] });
    render(<TabBar current="home" />);
    expect(screen.getByTestId('tab-home').getAttribute('aria-label')).toBe('Inbox');
  });
});

describe('ticket 1878: a message the agent never read stays in the chat, paused', () => {
  const paused = (id: string, text: string, ts: number) => ({ id, clientId: `c-${id}`, sessionId: 'r', role: 'user', ts, queued: true, paused: { reason: 'Stopped before the agent read it.' }, parts: [{ type: 'text', text }] }) as Message;
  const rows = [paused('q1', 'first one', now - 2), paused('q2', 'second one', now - 1)];
  const seed = () => usePhone.setState({ conn: 'online', projects: [project], sessions: { r: session('r', { status: 'idle' }) }, attention: [], profiles: [], chats: { r: { messages: rows, pending: [], streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  const host = () => ({ call: vi.fn(async (m: string) => (m === 'session.messages' ? { messages: rows, pendingPermissions: [] } : {})), retryNow: vi.fn() }) as unknown as Connection;
  it('shows each with Resume, Edit and Remove, and Resume all once on the newest', () => {
    seed();
    render(<ConnContext.Provider value={host()}><ChatScreen id="r" /></ConnContext.Provider>);
    expect(screen.getAllByTestId('paused-message')).toHaveLength(2);
    expect(screen.getAllByTestId('paused-resume')).toHaveLength(2);
    expect(screen.getAllByTestId('paused-edit')).toHaveLength(2);
    expect(screen.getAllByTestId('paused-remove')).toHaveLength(2);
    expect(screen.getAllByTestId('paused-resume-all')).toHaveLength(1);
    expect(screen.queryByTestId('queue-edit')).toBeNull();
  });
  it('Resume all sends them oldest first, each with its own id, marked as a resume', async () => {
    seed();
    const c = host();
    render(<ConnContext.Provider value={c}><ChatScreen id="r" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('paused-resume-all'));
    await vi.waitFor(() => expect(vi.mocked(c.call).mock.calls.filter(([m]) => m === 'session.send')).toHaveLength(2));
    const sent = vi.mocked(c.call).mock.calls.filter(([m]) => m === 'session.send').map(([, p]) => (p as { input: unknown }).input);
    expect(sent).toEqual([{ text: 'first one', resume: true, clientId: 'c-q1' }, { text: 'second one', resume: true, clientId: 'c-q2' }]);
  });
});
