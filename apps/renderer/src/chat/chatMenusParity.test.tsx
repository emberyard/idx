import { CHAT_ACTIONS, CHAT_ACTION_SURFACES, type ChatActionId, keysFor } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { usePrefs } from '../theme/prefs';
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
/** ticket 632: Copy ▸ and More ▸ open in place; this lists the top rows plus what each group holds (the Back row left out). */
const deepTexts = (menu: HTMLElement) => {
  const all = itemTexts(menu);
  for (const g of ['Copy', 'More']) {
    const row = within(menu).getAllByRole('menuitem').find((i) => i.textContent === g);
    if (!row) continue;
    fireEvent.click(row);
    all.push(...itemTexts(menu).slice(1));
    fireEvent.click(within(menu).getAllByRole('menuitem')[0]!);
  }
  return all;
};
/** The key a menu really prints for an action that has a shortcut. */
const printsKey = (texts: string[], id: ChatActionId) => {
  const t = texts.find((x) => x.startsWith(ROW[id]!.label));
  return t?.endsWith(formatShortcut(keysFor(ROW[id]!.shortcut!)));
};

describe('chat menus agree (ticket 529)', () => {
  it('the header menu, the sidebar row (⋯ and right-click) and a chat with no project spell and key every chat action from CHAT_ACTIONS', async () => {
    const header = renderWithIdx(<SessionHeader />, { state });
    await header.user.click(screen.getByRole('button', { name: 'More chat actions' }));
    const headerTexts = deepTexts(screen.getByRole('menu', { name: 'Chat' }));
    header.unmount();

    const side = renderWithIdx(<Sidebar />, { state });
    const row = screen.getByRole('button', { name: /Add farewell/ });
    fireEvent.contextMenu(row);
    const sideTexts = deepTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    const other = screen.getByRole('button', { name: /Other chat/ });
    fireEvent.contextMenu(other);
    const otherTexts = deepTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    act(() => usePrefs.getState().update({ sidebarSide: 'chats' })); // ticket 1563: chats with no project are the Chats side
    fireEvent.contextMenu(screen.getByRole('button', { name: /Quick one/ }));
    const quickTexts = deepTexts(screen.getByRole('menu', { name: 'Chat actions' }));
    side.unmount();

    const surfaces = { header: headerTexts, sidebar: sideTexts, 'chat with no project': quickTexts, 'row of another chat': otherTexts };
    const byId = Object.fromEntries(Object.entries(surfaces).map(([name, texts]) => [name, seen(texts)]));
    // The actions the header and the sidebar both carry have the same label; the front row prints the same key.
    // ticket 632: every menu lists only what can work now (these chats are idle, so Stop is left out everywhere). Whatever a surface
    // lists is still spelled and keyed from CHAT_ACTIONS (seen() above); Copy ▸ and More ▸ are opened by deepTexts.
    for (const id of ['rename', 'pin', 'fork', 'archive', 'popOut', 'showTerminal'] as ChatActionId[]) {
      for (const [name, list] of Object.entries(byId)) expect(list.map((x) => x.id), `${name} has ${id}`).toContain(id);
    }
    for (const [name, list] of Object.entries(byId)) expect(list.map((x) => x.id), `${name} has no Stop while idle`).not.toContain('stop');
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
    expect(quickTexts.some((t) => t.startsWith('Archive'))).toBe(true);
  });

  it('the command palette offers the same chat actions with the same words and keys', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: { ...state, paletteOpen: true } });
    const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
    const found: string[] = [];
    for (const id of ACTION_IDS.filter((x) => ROW[x]!.on.includes('palette'))) {
      if (id === 'useDefaultName') continue; // IDX-1587: only for a CEO or Team Lead chat that carries the person's own name (master.test.tsx)
      if (id === 'forkTo') continue; // ticket 460 A3: only while Labs ▸ Chat memory record allows the project (forkTo.test.tsx)
      if (id === 'stop' || id === 'runShell') continue; // ticket 632: left out unless it can work (Stop while live, Run last shell command with one to run)
      if (id === 'unpin' || id === 'dockBack' || id === 'showChat' || id === 'bringBack') continue; // the other state of pin / pop out / show terminal / put away
      if (id === 'putAway' || id === 'comeBack' || id === 'clearComeBack' || id === 'markHandled' || id === 'park' || id === 'unpark' || id === 'snoozeChat' || id === 'wakeChat') continue; // retired: Archive is the one way out of view
      await user.clear(input);
      await user.type(input, ROW[id]!.label);
      const options = screen.queryAllByRole('option').map((o) => o.textContent ?? '');
      // IDX-1183 (R2A2): "Archive" is also the start of the palette's "Archived" page entry; the command is the one that carries the action's key.
      const key = ROW[id]!.shortcut ? formatShortcut(keysFor(ROW[id]!.shortcut!)) : null;
      const mine = (key ? options.find((o) => o.startsWith(ROW[id]!.label) && o.endsWith(key)) : undefined) ?? options.find((o) => o.startsWith(ROW[id]!.label));
      expect(mine, `palette offers "${ROW[id]!.label}" (got ${options.join(' | ')})`).toBeDefined();
      found.push(mine!);
      if (ROW[id]!.shortcut) expect(mine!.endsWith(formatShortcut(keysFor(ROW[id]!.shortcut!))), `palette key of ${id}: ${mine}`).toBe(true);
    }
    seen(found);
    // Parity with the header: Rewind, Retry, Fork and Archive are all in the palette.
    for (const label of ['Rewind…', 'Retry last answer', 'Fork chat', 'Archive', 'Show terminal', 'Pop out to new window', 'Pin chat']) {
      expect(found.some((f) => f.startsWith(label)), label).toBe(true);
    }
  });

  // ticket 632: was "stays listed, dimmed, with its reason" (ticket 529/473); a command that cannot apply is now left out.
  it('a palette command that cannot apply is left out (never dimmed), so it cannot run', async () => {
    const idle = { ...state, sessions: { ...state.sessions, s1: makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell' }) }, paletteOpen: true };
    const { user, client } = renderWithIdx(<CommandPalette />, { state: idle });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Fork chat');
    expect(screen.queryAllByRole('option').some((o) => o.textContent?.startsWith('Fork chat'))).toBe(false);
    expect(screen.queryAllByRole('option').some((o) => o.getAttribute('aria-disabled') === 'true' && o.textContent?.includes(CHAT_ACTIONS.reasons.nothingToFork))).toBe(false);
    expect(client.calls.some((c) => c.method === 'session.fork')).toBe(false);
  });

  it('the surfaces list is exactly header, sidebar, palette and menubar', () => {
    expect([...CHAT_ACTION_SURFACES]).toEqual(['header', 'sidebar', 'palette', 'menubar']);
  });
});
