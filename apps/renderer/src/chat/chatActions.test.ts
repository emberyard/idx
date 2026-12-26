import { CHAT_ACTIONS, CHAT_ACTION_SURFACES, CHAT_STOP, CLI_FEATURES, MENU_DANGER, PUT_AWAY, keysFor } from '#config';
import { describe, expect, it, vi } from 'vitest';
import { buildChatActions, type ChatActionOps, type ChatFacts, chatMenuEntries, coordinatorDraftFacts } from './chatActions';

const facts = (over: Partial<ChatFacts> = {}): ChatFacts => ({
  sessionId: 's1', cli: 'claude', started: true, live: true, pinned: false, working: false, inFront: true, inViewWindow: false, poppedViewId: null,
  chatTerm: false, toggle: { state: 'offered', hint: 'The claude agent in a terminal' }, hasMessages: true, lastPromptId: 'u1', hasAnswer: true, hasShellBlock: true, hasResume: true, flagged: false, turn: 'idle', turnCause: 'nothing', ...over,
});
const ops = (): ChatActionOps => ({
  rename: vi.fn(), pin: vi.fn(), fork: vi.fn(), retry: vi.fn(), rewind: vi.fn(), stop: vi.fn(), archive: vi.fn(), popOut: vi.fn(), dockBack: vi.fn(), goToWindow: vi.fn(),
  showTerminal: vi.fn(), showChat: vi.fn(), openColumn: vi.fn(), copyAnswer: vi.fn(), runShell: vi.fn(), copyTranscript: vi.fn(), copyMarkdown: vi.fn(), copyId: vi.fn(), copyResume: vi.fn(),
  bringBack: vi.fn(),
});
const get = (surface: (typeof CHAT_ACTION_SURFACES)[number], f: ChatFacts, o = ops()) => {
  const list = buildChatActions(surface, f, o);
  return (id: string) => list.find((a) => a.id === id);
};

describe('chat actions builder (ticket 529)', () => {
  it('IDX-1680: every row of CHAT_ACTIONS is offered by the builder on some surface (no dead rows)', () => {
    const variants: Partial<ChatFacts>[] = [
      {}, { chatSnoozed: true }, { parked: true }, { forkToCli: true }, { masterNamed: true }, { poppedViewId: 'v1' }, { inViewWindow: true }, { chatTerm: true },
      { cli: 'gemini' }, { errorWaiting: true }, { pinned: true }, { toggle: { state: 'disabled', hint: 'h', reason: 'x' } },
    ];
    const offered = new Set<string>();
    const full = { ...ops(), forkSummary: vi.fn(), forkTo: vi.fn(), continueElsewhere: vi.fn(), useDefaultName: vi.fn(), summarise: vi.fn(), dismissError: vi.fn(), markUnread: vi.fn(), sideQuestion: vi.fn(), later: vi.fn() };
    for (const surface of CHAT_ACTION_SURFACES) for (const v of variants) for (const a of buildChatActions(surface, facts(v), full)) offered.add(a.id);
    const rows = Object.keys(CHAT_ACTIONS).filter((k) => k !== 'reasons');
    expect(rows.filter((k) => !offered.has(k))).toEqual([]);
  });
  it('every label comes from CHAT_ACTIONS, and the key from the shortcut table, on every surface', () => {
    for (const surface of CHAT_ACTION_SURFACES) {
      for (const a of buildChatActions(surface, facts(), ops())) {
        const row = CHAT_ACTIONS[a.id] as { label: string; shortcut?: Parameters<typeof keysFor>[0] };
        expect(a.label, `${surface}/${a.id}`).toBe(row.label);
        expect(a.keys, `${surface}/${a.id}`).toBe(row.shortcut ? keysFor(row.shortcut) : undefined);
      }
    }
  });
  it('an action appears only on the surfaces its row lists', () => {
    for (const surface of CHAT_ACTION_SURFACES) {
      for (const a of buildChatActions(surface, facts(), ops())) expect((CHAT_ACTIONS[a.id] as { on: readonly string[] }).on).toContain(surface);
    }
    expect(get('sidebar', facts())('openColumn')).toBeDefined();
    expect(get('header', facts())('openColumn')).toBeUndefined();
    expect(get('sidebar', facts())('copyTranscript')).toBeUndefined();
  });
  it('keys belong to the chat in front only (they act on it)', () => {
    expect(get('sidebar', facts({ inFront: false }))('fork')?.keys).toBeUndefined();
    expect(get('sidebar', facts())('fork')?.keys).toBe(keysFor('session.fork'));
  });
  it('Fork is dimmed with the reason, never removed: other agents, and a chat with nothing said', () => {
    expect(get('palette', facts({ cli: 'gemini' }))('fork')).toMatchObject({ disabled: true, reason: expect.stringContaining('Gemini') });
    expect(get('palette', facts({ started: false }))('fork')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.nothingToFork });
    expect(get('palette', facts({ cli: null }))('fork')).toMatchObject({ disabled: true, reason: CLI_FEATURES.unavailable });
    expect(get('palette', facts())('fork')?.disabled).toBe(false);
  });
  it('a dimmed action does nothing when run', () => {
    const o = ops();
    get('header', facts({ started: false }), o)('fork')?.run();
    expect(o.fork).not.toHaveBeenCalled();
    get('header', facts(), o)('fork')?.run();
    expect(o.fork).toHaveBeenCalledOnce();
  });
  it('Retry needs a finished answer and an idle chat; Rewind needs something said; both need the chat in front', () => {
    expect(get('header', facts({ working: true }))('retry')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.turnRunning });
    expect(get('header', facts({ lastPromptId: null }))('retry')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.nothingToRetry });
    expect(get('header', facts({ hasMessages: false }))('rewind')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.nothingToRewind });
    // Terminal chat: no stored messages, but a started CLI session has a transcript to copy; a chat with nothing at all is dimmed with the reason.
    for (const id of ['copyTranscript', 'copyMarkdown'] as const) {
      expect(get('header', facts({ hasMessages: false, started: true, chatTerm: true }))(id)).toMatchObject({ disabled: false });
      expect(get('header', facts({ hasMessages: false, started: false }))(id)).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.copyEmpty });
    }
    expect(get('sidebar', facts({ inFront: false }))('rewind')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.notInFront });
    expect(get('header', facts({ poppedViewId: 'v1' }))('rewind')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.inOwnWindow });
    const o = ops();
    get('palette', facts(), o)('retry')?.run();
    expect(o.retry).toHaveBeenCalledWith('u1');
  });
  it('Stop chat is dimmed while the chat is not running', () => {
    expect(get('palette', facts({ live: false }))('stop')).toMatchObject({ disabled: true, reason: 'Already stopped' });
    expect(get('palette', facts())('stop')?.disabled).toBe(false);
  });
  it('Pin reads Unpin once pinned; Pop out becomes Dock back in a chat window or when the chat is popped out', () => {
    expect(get('header', facts())('pin')?.label).toBe('Pin chat');
    expect(get('header', facts({ pinned: true }))('unpin')?.label).toBe('Unpin chat');
    expect(get('header', facts())('popOut')?.label).toBe('Pop out to new window');
    expect(get('header', facts({ inViewWindow: true }))('dockBack')?.label).toBe('Dock back');
    expect(get('header', facts({ inViewWindow: true }))('popOut')).toBeUndefined();
    const o = ops();
    get('sidebar', facts({ poppedViewId: 'v1' }), o)('dockBack')?.run();
    expect(o.dockBack).toHaveBeenCalledWith('v1');
    expect(get('sidebar', facts({ poppedViewId: 'v1' }))('goToWindow')).toBeDefined();
  });
  it('Show terminal follows the Chat | Terminal switch: Show chat when the terminal is showing, dimmed with its reason when it cannot start, absent when there is no switch', () => {
    expect(get('palette', facts())('showTerminal')?.label).toBe('Show terminal');
    expect(get('palette', facts({ chatTerm: true }))('showChat')?.label).toBe('Show chat');
    expect(get('palette', facts({ chatTerm: true }))('showTerminal')).toBeUndefined();
    expect(get('palette', facts({ toggle: { state: 'disabled', hint: 'h', reason: 'After the first reply' } }))('showTerminal')).toMatchObject({ disabled: true, reason: 'After the first reply' });
    const none = get('palette', facts({ toggle: { state: 'hidden' } }));
    expect(none('showTerminal')).toBeUndefined();
    expect(none('showChat')).toBeUndefined();
  });
  it('Archive is the one way out of view: Put away is never offered, Bring back only for a chat already put away', () => {
    const o = ops();
    expect(get('sidebar', facts(), o)('archive')).toBeDefined();
    expect(get('sidebar', facts(), o)('bringBack')).toBeUndefined();
    const away = get('header', facts({ chatSnoozed: true }), o);
    away('bringBack')?.run();
    expect(o.bringBack).toHaveBeenCalledOnce();
  });
  it('menu entries keep the order asked for, skip absent ids and carry key, dimming and reason', () => {
    const list = buildChatActions('header', facts({ started: false }), ops());
    const entries = chatMenuEntries(list, ['archive', 'nope' as never, 'fork']);
    expect(entries.map((e) => e.id)).toEqual(['archive', 'fork']);
    expect(entries[1]).toMatchObject({ label: 'Fork chat', disabled: true, description: CHAT_ACTIONS.reasons.nothingToFork, keys: keysFor('session.fork') });
  });
  it('IDX-587 Retry, Rewind, Stop and Archive are danger rows with a consequence line; the same label on every surface', () => {
    const f = facts({ lastPromptId: 'p1', hasMessages: true, live: true, started: true });
    const want = { retry: MENU_DANGER.retry, rewind: MENU_DANGER.rewind, stop: MENU_DANGER.stop, archive: MENU_DANGER.archive } as const;
    for (const surface of ['header', 'sidebar', 'palette', 'menubar'] as const) {
      for (const [id, hint] of Object.entries(want) as [keyof typeof want, string][]) {
        const a = get(surface, f)(id);
        if (!a) continue;
        expect(a, `${surface} ${id}`).toMatchObject({ destructive: true, description: hint, label: CHAT_ACTIONS[id].label });
      }
    }
    const entries = chatMenuEntries(buildChatActions('header', f, ops()), ['fork', 'archive']);
    expect(entries[0]).not.toHaveProperty('destructive');
    expect(entries[1]).toMatchObject({ destructive: true, description: MENU_DANGER.archive });
    // a dimmed danger row says why instead of the consequence
    expect(get('header', facts({ live: false }))('stop')).toMatchObject({ disabled: true, description: CHAT_STOP.copy.menuAlready });
  });
  it('IDX-541 Run last shell command: on the header, palette and menu bar (with its key), not the sidebar; dimmed with the reason when the answer has no shell block', () => {
    for (const surface of ['header', 'palette', 'menubar'] as const) {
      const a = get(surface, facts())('runShell');
      expect(a?.label, surface).toBe('Run last command');
      expect(a?.keys, surface).toBe(keysFor('shell.runLast'));
      expect(a?.disabled, surface).toBe(false);
    }
    expect(get('sidebar', facts())('runShell')).toBeUndefined();
    const none = get('header', facts({ hasShellBlock: false }))('runShell');
    expect(none?.disabled).toBe(true);
    expect(none?.reason).toBe(CHAT_ACTIONS.reasons.noShellBlock);
  });
  it('IDX-541 the run op is called only when enabled', () => {
    const o = ops();
    get('header', facts(), o)('runShell')?.run();
    expect(o.runShell).toHaveBeenCalledTimes(1);
    const o2 = ops();
    get('header', facts({ hasShellBlock: false }), o2)('runShell')?.run();
    expect(o2.runShell).not.toHaveBeenCalled();
  });

  it('IDX-1587 a CEO or Team Lead chat: no Pin, Archive dimmed with the reason, Pop out, Open beside, Rename and Stop on', () => {
    const a = get('sidebar', facts({ coordinator: true }));
    expect(a('pin')).toBeUndefined();
    expect(a('unpin')).toBeUndefined();
    expect(a('archive')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.coordinatorArchive });
    for (const id of ['popOut', 'openColumn', 'rename', 'stop']) expect(a(id), id).toMatchObject({ disabled: false });
    expect(get('header', facts({ coordinator: true }))('pin')).toBeUndefined();
    expect(get('sidebar', facts())('pin')).toBeDefined();
  });
  it('IDX-1587 a coordinator with no chat yet can leave for its own window; the rest is dimmed with its reason', () => {
    const o = ops();
    const a = get('sidebar', coordinatorDraftFacts({ inFront: false, poppedViewId: null, inViewWindow: false }), o);
    expect(a('popOut')).toMatchObject({ disabled: false });
    a('popOut')!.run();
    expect(o.popOut).toHaveBeenCalledTimes(1);
    expect(a('rename')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.draftRename });
    expect(a('openColumn')).toMatchObject({ disabled: true, reason: CHAT_ACTIONS.reasons.draftBeside });
    expect(a('archive')).toMatchObject({ disabled: true });
    expect(a('stop')).toMatchObject({ disabled: true });
    expect(a('pin')).toBeUndefined();
    // already in a window: the same row reads Go to its window / Dock back
    const b = get('sidebar', coordinatorDraftFacts({ inFront: false, poppedViewId: 'v1', inViewWindow: false }), ops());
    expect(b('popOut')).toBeUndefined();
    expect(b('dockBack')).toBeDefined();
    expect(b('goToWindow')).toBeDefined();
  });
});
