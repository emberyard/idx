import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_TEST_IDS } from '@idx/phone-core';
import { CHAT_SYNC, PHONE_REMOTE } from '@idx/protocol/config';
import type { Permission, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { Home } from './screens/Home';
import { ProjectScreen } from './screens/Project';
import { NO_SAFETY, setChat, setHome, usePhone } from './store';

/** IDX-1592 areas 2 and 4: compact Inbox triage, and "Needs the Mac" in the list and in the chat. */
const call = vi.fn(async (m: string) => (m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
const conn = { call, retryNow: vi.fn(), on: () => () => undefined } as unknown as Connection;
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'needs_you', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over } as Session);
const KNOWN = { safe: 'pnpm test', caution: 'pnpm install', serious: 'git reset --hard' } as const;
const perm = (sessionId: string, level: keyof typeof KNOWN): Permission =>
  ({ id: `r-${sessionId}`, sessionId, tool: 'Bash', ts: 1, title: `Run ${sessionId}`, input: { command: KNOWN[level] }, description: `run ${sessionId}`, risk: { level, reason: 'because' }, allowAlways: false } as unknown as Permission);

beforeEach(() => { call.mockClear(); usePhone.setState({ conn: 'online', safety: NO_SAFETY, waiting: {}, sessions: {}, attention: [], projects: [], loadedAt: 1, fromCache: false }); });
afterEach(() => { cleanup(); window.location.hash = ''; });

const waiting = (ids: readonly string[], levels: Record<string, keyof typeof KNOWN>) => {
  setHome({ projects: [project], sessions: ids.map((id) => session(id)), attention: ids.map((id, i) => ({ sessionId: id, projectId: 'p1', kind: 'permission' as const, since: i + 1 })), profiles: [] });
  usePhone.setState({ conn: 'online', loadedAt: 1, fromCache: false, waiting: Object.fromEntries(ids.map((id) => [id, perm(id, levels[id] ?? 'caution')])) });
  render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
};

describe('Inbox triage (area 2)', () => {
  it('three waiting are three compact rows, each with one primary button', () => {
    waiting(['a', 'b', 'c'], { a: 'caution', b: 'serious', c: 'caution' });
    const cards = screen.getAllByTestId('needs-card');
    expect(cards).toHaveLength(3);
    for (const c of cards) {
      expect(c.hasAttribute('data-compact')).toBe(true);
      expect(within(c).getAllByRole('button').filter((b) => b.getAttribute('data-testid') !== 'needs-expand')).toHaveLength(1);
      expect(within(c).queryByTestId(APPROVAL_TEST_IDS.deny)).toBeNull();
    }
  });

  it('a high-risk request offers Review, never Allow, and Review opens the full card instead of answering', () => {
    waiting(['a', 'b'], { a: 'caution', b: 'serious' });
    const high = screen.getAllByTestId('needs-card').find((c) => c.getAttribute('data-risk') === 'high')!;
    expect(within(high).queryByTestId(APPROVAL_TEST_IDS.allow)).toBeNull();
    fireEvent.click(within(high).getByTestId(APPROVAL_TEST_IDS.review));
    expect(call.mock.calls.filter((c) => c[0] === 'session.answerPermission')).toEqual([]);
    const open = screen.getAllByTestId('needs-card').find((c) => !c.hasAttribute('data-compact'))!;
    expect(open.getAttribute('data-risk')).toBe('high');
    expect(within(open).getByTestId('needs-collapse')).toBeTruthy();
    expect(within(open).getByTestId(APPROVAL_TEST_IDS.deny)).toBeTruthy();
  });

  it('a tap on a row opens that one card, one at a time, and Show less folds it back', () => {
    waiting(['a', 'b', 'c'], { a: 'caution', b: 'caution', c: 'caution' });
    fireEvent.click(screen.getAllByTestId('needs-expand')[0]!);
    expect(screen.getAllByTestId('needs-card').filter((c) => !c.hasAttribute('data-compact'))).toHaveLength(1);
    expect(screen.getAllByTestId('needs-expand')).toHaveLength(2);
    fireEvent.click(screen.getAllByTestId('needs-expand')[0]!);
    expect(screen.getAllByTestId('needs-card').filter((c) => !c.hasAttribute('data-compact'))).toHaveLength(1);
    fireEvent.click(screen.getByTestId('needs-collapse'));
    expect(screen.getAllByTestId('needs-card').every((c) => c.hasAttribute('data-compact'))).toBe(true);
  });

  it('one waiting stays the full card', () => {
    waiting(['a'], { a: 'caution' });
    expect(screen.getByTestId('needs-card').hasAttribute('data-compact')).toBe(false);
    expect(PHONE_REMOTE.app.triage.compactMin).toBe(2);
  });
});

describe('Needs the Mac (area 4)', () => {
  const profiles = [{ id: 'a', provider: 'claude', metered: false }, { id: 'bill', provider: 'claude', metered: true }] as unknown as Profile[];
  const chats = [
    session('plain', { title: 'Plain chat', status: 'idle' }),
    session('gem', { title: 'Gemini terminal', kind: 'gemini', status: 'idle', handoff: { terminalId: 't1', since: 1 } as never }),
    session('auto', { title: 'Auto terminal', status: 'idle', permissionMode: 'auto' as never, handoff: { terminalId: 't2', since: 1 } as never }),
    session('bill', { title: 'Billed terminal', status: 'idle', profileId: 'bill', handoff: { terminalId: 't3', since: 1 } as never }),
    session('okterm', { title: 'Claude terminal', status: 'idle', handoff: { terminalId: 't4', since: 1 } as never }),
  ];
  const seed = () => { setHome({ projects: [project], sessions: chats, attention: [], profiles }); usePhone.setState({ conn: 'online', loadedAt: 1, fromCache: false, profiles }); };

  it('the list tags exactly the chats the guard refuses, with the reason line', () => {
    seed();
    render(<ConnContext.Provider value={conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    const rows = screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('terminal') || li.textContent?.includes('Plain'));
    const tagged = rows.filter((li) => within(li).queryByTestId('mac-tag')).map((li) => li.textContent ?? '');
    expect(tagged).toHaveLength(3);
    expect(tagged.join('|')).toContain('Gemini terminal');
    expect(tagged.join('|')).toContain('Auto terminal');
    expect(tagged.join('|')).toContain('Billed terminal');
    expect(screen.getAllByTestId('mac-line').map((l) => l.textContent).sort()).toEqual([
      PHONE_REMOTE.app.needsMac.line('billed per token'), PHONE_REMOTE.app.needsMac.line('runs without asking'), PHONE_REMOTE.app.needsMac.line('terminal chat'),
    ].sort());
  });

  it('inside the chat: a banner with the same reason, a dimmed box, and nothing is sent', () => {
    seed();
    setChat('auto', [], []);
    render(<ConnContext.Provider value={conn}><ChatScreen id="auto" /></ConnContext.Provider>);
    expect(screen.getByTestId('mac-banner').textContent).toContain(CHAT_SYNC.phoneTerminal.mode);
    expect((screen.getByTestId('composer') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByTestId('send') as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('form.composer')?.hasAttribute('inert')).toBe(true);
    act(() => undefined);
    expect(call.mock.calls.filter((c) => c[0] === 'session.send')).toEqual([]);
  });

  it('a chat the guard accepts has no banner and a live box', () => {
    seed();
    setChat('okterm', [], []);
    render(<ConnContext.Provider value={conn}><ChatScreen id="okterm" /></ConnContext.Provider>);
    expect(screen.queryByTestId('mac-banner')).toBeNull();
    expect((screen.getByTestId('composer') as HTMLTextAreaElement).disabled).toBe(false);
  });
});
