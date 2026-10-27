import { CHAT_ACTIONS, CHAT_ACTION_SURFACES, type ChatActionId, keysFor } from '#config';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatShortcut } from '../lib/format';
import { CommandPalette } from '../palette/CommandPalette';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from '../sidebar/Sidebar';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from './SessionHeader';

/*
 * ticket 529: the chat header menu, the sidebar chat row menu, a chat with no project's row menu and the command palette all offer
 * the same chat actions. This test reads what each REALLY shows (not the builder's list) and fails when two of them disagree on an
 * action's label or key: a surface that spells a label itself ("Rename…", "Fork", "Open in new window" for a pop out) is caught here.
 * The menu bar is checked against the same table in apps/desktop/src/main/menu/app-menu.test.ts.
 */

const ROW = CHAT_ACTIONS as unknown as Record<string, { label: string; shortcut?: Parameters<typeof keysFor>[0]; on: readonly string[] }>;
const ACTION_IDS = (Object.keys(CHAT_ACTIONS) as Array<ChatActionId | 'reasons'>).filter((k): k is ChatActionId => k !== 'reasons');
/** The first word of each label names the verb; a menu item that starts with one must be spelled exactly as the table says. */
const VERBS = ['Rename', 'Pin', 'Unpin', 'Fork', 'Retry', 'Rewind', 'Stop', 'Archive', 'Pop', 'Dock'];
const LABELS = ACTION_IDS.map((id) => ROW[id]!.label);

const sessions = {
  s1: makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1', lastEventAt: Date.now() }),
  s2: makeSession({ id: 's2', projectId: 'p1', title: 'Other chat', providerSessionId: 'prov-2', lastEventAt: Date.now() - 1000 }),
};
const state = {
  activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }), q1: makeProject({ id: 'q1', name: 'Quick one', kind: 'sandbox', quick: true }) },
  sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', providerSessionId: 'prov-q', lastEventAt: Date.now() }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  nav: { ...DEFAULT_NAV, expanded: ['p1'], quickOpen: true },
  messages: { s1: [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello.')] }),
  ] },
};

/** Every chat-action item in a menu or list: the table action it is, its text and its key. */
function seen(texts: string[]): Array<{ id: ChatActionId; label: string; keys: string | undefined }> {
  const out: Array<{ id: ChatActionId; label: string; keys: string | undefined }> = [];
  for (const text of texts) {
    const hit = ACTION_IDS.filter((id) => text.startsWith(ROW[id]!.label)).sort((a, b) => ROW[b]!.label.length - ROW[a]!.label.length)[0];
    if (hit) {
      const keys = ROW[hit]!.shortcut ? keysFor(ROW[hit]!.shortcut!) : undefined;
      out.push({ id: hit, label: ROW[hit]!.label, keys: keys && text.endsWith(formatShortcut(keys)) ? keys : undefined });
      continue;
    }
    // Not a table label: it must not start with a table verb (a hand-spelled "Fork", "Rename…", "Archive project").
    const verb = VERBS.find((v) => text.startsWith(v));
    expect(verb, `"${text}" is spelled outside CHAT_ACTIONS (labels: ${LABELS.join(' | ')})`).toBeUndefined();
  }
  return out;
}
const itemTexts = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent ?? '');
/** The key a menu really prints for an action that has a shortcut. */
const printsKey = (texts: string[], id: ChatActionId) => {
  const t = texts.find((x) => x.startsWith(ROW[id]!.label));
  return t?.endsWith(formatShortcut(keysFor(ROW[id]!.shortcut!)));
};

describe('chat menus agree (ticket 529)', () => {
  it('the header menu, the sidebar row (⋯ and right-click) and a chat with no project spell and key every chat action from CHAT_ACTIONS', async () => {
    const header = renderWithIdx(<SessionHeader />, { state });
    await header.user.click(screen.getByRole('button', { name: 'More chat actions' }));
    const headerTexts = itemTexts(screen.getByRole('menu', { name: 'Chat' }));
    header.unmount();

    const side = renderWithIdx(<Sidebar />, { state });
    const row = screen.getByRole('button', { name: /Add farewell/ });
    fireEvent.contextMenu(row);
    const sideTexts = itemTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    const other = screen.getByRole('button', { name: /Other chat/ });
    fireEvent.contextMenu(other);
    const otherTexts = itemTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Quick one/ }));
    const quickTexts = itemTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    side.unmount();

    const surfaces = { header: headerTexts, sidebar: sideTexts, 'chat with no project': quickTexts, 'row of another chat': otherTexts };
    const byId = Object.fromEntries(Object.entries(surfaces).map(([name, texts]) => [name, seen(texts)]));
    // The actions the header and the sidebar both carry have the same label; the front row prints the same key.
    // ticket 632: the header menu lists only what can work now (this chat is idle, so Stop is left out there; the row menus follow
    // when the app-wide menu model lands). Whatever a surface lists is still spelled and keyed from CHAT_ACTIONS (seen() above).
    for (const id of ['rename', 'pin', 'fork', 'archive', 'popOut', 'stop', 'showTerminal'] as ChatActionId[]) {
      for (const [name, list] of Object.entries(byId)) {
        if (name === 'header' && id === 'stop') continue;
        expect(list.map((x) => x.id), `${name} has ${id}`).toContain(id);
      }
    }
    for (const id of ['rename', 'fork', 'archive', 'popOut'] as ChatActionId[]) {
      expect(printsKey(headerTexts, id), `header key of ${id}`).toBe(true);
      expect(printsKey(sideTexts, id), `sidebar key of ${id}`).toBe(true);
    }
    // Rewind and Retry act on the transcript in front: the header and the front row have them; another chat's row does not.
    expect(byId.header!.map((x) => x.id)).toEqual(expect.arrayContaining(['rewind']));
    expect(byId.sidebar!.map((x) => x.id)).toEqual(expect.arrayContaining(['retry', 'rewind']));
    expect(byId['row of another chat']!.map((x) => x.id)).not.toContain('rewind');
    // A key hint on a row that is not in front would lie (the keys act on the chat in front).
    expect(printsKey(otherTexts, 'rename')).toBe(false);
    // A chat with no project gets the chat menu, never the project one.
    expect(quickTexts.some((t) => /Archive project|Discard sandbox/.test(t))).toBe(false);
    expect(quickTexts.some((t) => t.startsWith('Archive chat'))).toBe(true);
  });

  it('the command palette offers the same chat actions with the same words and keys', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: { ...state, paletteOpen: true } });
    const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
    const found: string[] = [];
    for (const id of ACTION_IDS.filter((x) => ROW[x]!.on.includes('palette'))) {
      if (id === 'unpin' || id === 'dockBack' || id === 'showChat' || id === 'clearComeBack' || id === 'unpark') continue; // the other state of pin / pop out / show terminal / come back / park
      await user.clear(input);
      await user.type(input, ROW[id]!.label);
      const options = screen.getAllByRole('option').map((o) => o.textContent ?? '');
      const mine = options.find((o) => o.startsWith(ROW[id]!.label));
      expect(mine, `palette offers "${ROW[id]!.label}" (got ${options.join(' | ')})`).toBeDefined();
      found.push(mine!);
      if (ROW[id]!.shortcut) expect(mine!.endsWith(formatShortcut(keysFor(ROW[id]!.shortcut!))), `palette key of ${id}: ${mine}`).toBe(true);
    }
    seen(found);
    // Parity with the header: Rewind, Retry, Fork and Archive are all in the palette.
    for (const label of ['Rewind…', 'Retry last answer', 'Fork chat', 'Archive chat', 'Show terminal', 'Pop out to new window', 'Pin chat', 'Stop chat']) {
      expect(found.some((f) => f.startsWith(label)), label).toBe(true);
    }
  });

  it('a palette command that cannot apply stays listed, dimmed, with its reason, and does nothing', async () => {
    const idle = { ...state, sessions: { ...state.sessions, s1: makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell' }) }, paletteOpen: true };
    const { user, client } = renderWithIdx(<CommandPalette />, { state: idle });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Fork chat');
    const fork = screen.getAllByRole('option').find((o) => o.textContent?.startsWith('Fork chat'))!;
    expect(fork).toHaveAttribute('aria-disabled', 'true');
    expect(fork.textContent).toContain(CHAT_ACTIONS.reasons.nothingToFork);
    await user.click(fork);
    expect(client.calls.some((c) => c.method === 'session.fork')).toBe(false);
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument(); // still open
  });

  it('the surfaces list is exactly header, sidebar, palette and menubar', () => {
    expect([...CHAT_ACTION_SURFACES]).toEqual(['header', 'sidebar', 'palette', 'menubar']);
  });
});
