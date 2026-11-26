import { CHAT_ACTIONS } from '#config';
import { describe, expect, it, vi } from 'vitest';
import type { MenuEntry } from '../ui';
import { buildChatActions, type ChatActionOps, type ChatFacts } from './chatActions';
import { buildChatMenu } from './chatMenu';

/**
 * IDX-1476: the owner could not find how to run a chat in its terminal. Show terminal (⌥⌘.) was two levels deep (⋯ ▸ More ▸ Show terminal),
 * so the chat menu of the header and of the sidebar row now lists it (and Show chat, the way back) at its top level, next to Rename.
 */
const facts = (over: Partial<ChatFacts> = {}): ChatFacts => ({
  sessionId: 's1', cli: 'claude', started: true, live: true, pinned: false, working: false, inFront: true, inViewWindow: false, poppedViewId: null,
  chatTerm: false, toggle: { state: 'offered', hint: 'The claude agent in a terminal' }, hasMessages: true, lastPromptId: 'u1', hasAnswer: true, hasShellBlock: true, hasResume: true, flagged: false, turn: 'idle', turnCause: 'nothing', ...over,
});
const ops = (): ChatActionOps => ({
  rename: vi.fn(), pin: vi.fn(), fork: vi.fn(), retry: vi.fn(), rewind: vi.fn(), stop: vi.fn(), archive: vi.fn(), popOut: vi.fn(), dockBack: vi.fn(), goToWindow: vi.fn(),
  showTerminal: vi.fn(), showChat: vi.fn(), openColumn: vi.fn(), copyAnswer: vi.fn(), runShell: vi.fn(), copyTranscript: vi.fn(), copyMarkdown: vi.fn(), copyId: vi.fn(), copyResume: vi.fn(),
  comeBack: vi.fn(), clearComeBack: vi.fn(), markHandled: vi.fn(), putAway: vi.fn(), bringBack: vi.fn(),
});
const topLabels = (l: MenuEntry[]) => l.flatMap((e) => (e.kind === 'item' ? [e.label] : []));
const moreLabels = (l: MenuEntry[]) => {
  const more = l.find((e) => e.kind === 'item' && e.id === 'more-group');
  return more && more.kind === 'item' ? topLabels(more.submenu ?? []) : [];
};

describe('Show terminal is a top-level chat menu row (IDX-1476)', () => {
  for (const surface of ['header', 'sidebar'] as const) {
    it(`${surface}: Show terminal sits at the top, not under More`, () => {
      const menu = buildChatMenu(buildChatActions(surface, facts(), ops()), { inFront: true, surface });
      expect(topLabels(menu)).toContain(CHAT_ACTIONS.showTerminal.label);
      expect(moreLabels(menu)).not.toContain(CHAT_ACTIONS.showTerminal.label);
    });
    it(`${surface}: a chat shown as its terminal offers Show chat at the top`, () => {
      const menu = buildChatMenu(buildChatActions(surface, facts({ chatTerm: true }), ops()), { inFront: true, surface });
      expect(topLabels(menu)).toContain(CHAT_ACTIONS.showChat.label);
      expect(topLabels(menu)).not.toContain(CHAT_ACTIONS.showTerminal.label);
    });
  }
  it('a CLI that cannot show its terminal gets no top row', () => {
    const menu = buildChatMenu(buildChatActions('header', facts({ toggle: { state: 'hidden' } as ChatFacts['toggle'] }), ops()), { inFront: true, surface: 'header' });
    expect(topLabels(menu)).not.toContain(CHAT_ACTIONS.showTerminal.label);
  });
});
