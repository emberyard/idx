import { CHAT_MENU, SIMPLER } from '#config';
import { describe, expect, it } from 'vitest';
import { buildChatActions, type ChatActionOps, type ChatFacts } from './chatActions';
import { buildChatMenu, buildFullChatMenu } from './chatMenu';
import { flattenMenu } from './paletteChat';
import type { MenuEntry } from '../ui';

/** ticket 1600: the chat menu is three groups plus Panels plus ONE All actions row; every other action is a row of the palette on that chat. */
const noop = () => undefined;
const facts = (o: Partial<ChatFacts> = {}): ChatFacts => ({
  sessionId: 'a', cli: 'claude', started: true, live: true, pinned: false, working: false, inFront: true, inViewWindow: false, poppedViewId: null, chatTerm: false,
  toggle: { state: 'offered', hint: 'Continue in the CLI' } as unknown as ChatFacts['toggle'], hasMessages: true, lastPromptId: 'p', hasAnswer: true, hasShellBlock: true, hasResume: true,
  flagged: false, turn: 'idle', turnCause: null, parked: false, chatSnoozed: false, forkToCli: true, ...o,
});
const ops = (): ChatActionOps => ({
  rename: noop, pin: noop, fork: noop, forkTo: noop, retry: noop, rewind: noop, stop: noop, archive: noop, popOut: noop, dockBack: noop, showTerminal: noop, showChat: noop,
  openColumn: noop, copyAnswer: noop, copyTranscript: noop, copyMarkdown: noop, copyId: noop, copyResume: noop, runShell: noop, bringBack: noop, summarise: noop,
});
const item = (id: string, label: string, extra: Partial<Extract<MenuEntry, { kind: 'item' }>> = {}): MenuEntry => ({ kind: 'item', id, label, onSelect: noop, ...extra });
const labelsOf = (menu: readonly MenuEntry[]): string[] => menu.flatMap((e) => (e.kind === 'item' ? [e.label] : []));

describe('the short chat menu', () => {
  const panels = [item('more-diff', 'Changes'), item('more-agents', 'Work'), item('more-host', 'This Mac'), item('phone-group', CHAT_MENU.phone, { submenu: [item('phone', 'Allow phone access')] })];
  const acts = () => buildChatActions('header', facts(), ops());
  const menu = () => buildChatMenu(acts(), { inFront: true, surface: 'header', panels, allActions: noop });

  it('has at most SIMPLER.maxMenuRows top rows in three groups, then Panels, then one All actions row', () => {
    const m = menu();
    const labels = labelsOf(m);
    const top = labels.slice(0, labels.indexOf('Changes'));
    expect(top.length).toBeLessThanOrEqual(SIMPLER.maxMenuRows);
    // ticket 1899: Terminal is the header's own switch and Retry is the button under the answer (both stay in All actions)
    expect(top).toEqual(['Rename chat', 'Pin chat', 'Fork chat', CHAT_MENU.copy, 'Archive', 'Pop out to new window', 'Stop', 'Rewind…']);
    expect(m.filter((e) => e.kind === 'label').map((e) => (e.kind === 'label' ? e.label : ''))).toEqual(['This chat', 'View', 'Work', 'Panels']);
    expect(labels.slice(labels.indexOf('Changes'))).toEqual(['Changes', 'Work', 'This Mac', CHAT_MENU.phone, CHAT_MENU.allActions]);
    expect(labels.filter((l) => l === CHAT_MENU.allActions)).toHaveLength(1);
    expect(labels).not.toContain('More');
  });

  it('a sidebar row has the same top rows plus Show terminal (Rewind is for the chat in front) and no Panels', () => {
    const row = buildChatMenu(buildChatActions('sidebar', facts({ inFront: false }), ops()), { inFront: false, surface: 'sidebar', allActions: noop });
    expect(labelsOf(row)).toEqual(['Rename chat', 'Pin chat', 'Fork chat', CHAT_MENU.copy, 'Archive', 'Show terminal', 'Pop out to new window', 'Stop', CHAT_MENU.allActions]);
  });

  it('a group with no row draws no label', () => {
    const idle = buildChatMenu(buildChatActions('sidebar', facts({ inFront: false, live: false }), ops()), { inFront: false, surface: 'sidebar', allActions: noop });
    expect(idle.filter((e) => e.kind === 'label').map((e) => (e.kind === 'label' ? e.label : ''))).toEqual(['This chat', 'View']);
  });

  it('every action of the old long menu is a row of All actions with its own words and key', () => {
    const a = acts();
    const x = { inFront: true, surface: 'header' as const, more: [item('chat-width', 'Chat width', { keys: '⌃⌘W', submenu: [item('w-wide', 'Wide')] }), item('phone', 'Allow phone access', { checked: true })] };
    const rows = flattenMenu(buildFullChatMenu(a, x));
    const byLabel = new Map(rows.map((r) => [r.label, r]));
    // every action the builder offers (the menu's own rows too) is there, spelled and keyed as in the table
    for (const act of a.filter((x) => x.id !== 'summarise')) { // Summarise was never in the menu (the palette has it)
      const row = byLabel.get(act.label);
      expect(row, act.label).toBeDefined();
      if (act.keys) expect(row!.keys, act.label).toBe(act.keys);
    }
    // a submenu's choices keep their parent's name, a switch that is on says so, a group (Copy, More) is transparent
    expect(byLabel.get('Chat width: Wide')).toBeDefined();
    expect(byLabel.get('Allow phone access')!.on).toBe(true);
    expect(rows.some((r) => r.label.startsWith('More'))).toBe(false);
    expect(byLabel.get('Copy chat reference')).toBeDefined();
    expect(byLabel.get('Copy resume command')).toBeDefined();
  });
});
