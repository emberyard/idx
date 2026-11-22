import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetBypassConfirms } from '@idx/phone-core';
import type { Permission, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { resetPendingAllows, ToolActions } from './parts/Approve';
import { PermissionCard } from './parts/PermissionCard';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { NO_SAFETY, usePhone } from './store';

// IDX-1343: the web phone asks no more than the Mac.
const LONG = 'pnpm --filter ./packages/* run build && '.repeat(10);
const perm = (level: 'safe' | 'caution' | 'serious', extra: Record<string, unknown> = {}): Permission =>
  ({ id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'pnpm -r test' }, risk: { level, reason: 'because' }, allowAlways: true, ...extra } as unknown as Permission);
const session = (over: Partial<Session> = {}): Session =>
  ({ id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over } as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;

function host(facts: Partial<typeof NO_SAFETY> = {}) {
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'safety.get') return { ...NO_SAFETY, alwaysBypassIntroduced: false, imported: true, ...facts };
    if (method === 'session.create') return session({ id: 'new', permissionMode: params.permissionMode as Session['permissionMode'] });
    if (method === 'session.setMode') return session({ permissionMode: params.mode as Session['permissionMode'] });
    if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
    return {};
  });
  return { call, conn: { call, retryNow: vi.fn() } as unknown as Connection };
}
const answers = (call: ReturnType<typeof host>['call']) => call.mock.calls.filter((c) => c[0] === 'session.answerPermission').map((c) => (c[1] as { decision: string }).decision);

beforeEach(() => { forgetBypassConfirms(); usePhone.setState({ conn: 'online', safety: NO_SAFETY }); });
afterEach(() => { resetPendingAllows(); cleanup(); window.location.hash = ''; window.localStorage.clear(); });

describe('approval tiers (items 1 and 4)', () => {
  const card = (p: Permission, conn: Connection) => render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);

  it('medium with the whole command on the card: one tap sends', async () => {
    const { call, conn } = host();
    card(perm('caution'), conn);
    await act(async () => { fireEvent.click(screen.getByTestId('allow')); });
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(answers(call)).toEqual(['allow']);
  });

  it('medium with the command folded: the sheet with the whole command, then one tap', async () => {
    const { call, conn } = host();
    card(perm('caution', { input: { command: LONG } }), conn);
    fireEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm')).toBeTruthy();
    expect(answers(call)).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByTestId('allow-confirm-send')); });
    expect(answers(call)).toEqual(['allow']);
  });

  it('high: Review, then one tap on Allow (no hold)', async () => {
    const { call, conn } = host();
    card(perm('serious'), conn);
    fireEvent.click(screen.getByTestId('review'));
    const allow = screen.getByTestId('allow-confirm-send');
    expect(allow.className).not.toMatch(/btn-hold/);
    await act(async () => { fireEvent.click(allow); });
    expect(answers(call)).toEqual(['allow']);
  });

  it('Always allow: visible, one tap, no sheet; never on high', async () => {
    const { call, conn } = host();
    card(perm('caution'), conn);
    await act(async () => { fireEvent.click(screen.getByTestId('always')); });
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(answers(call)).toEqual(['always']);
    cleanup();
    card(perm('serious'), conn);
    expect(screen.queryByTestId('always')).toBeNull();
  });

  it('the Inbox card cuts a command to one line, so medium there still shows the whole command first', async () => {
    const { call, conn } = host();
    render(<ConnContext.Provider value={conn}><ToolActions p={perm('caution')} sessionId="s1" variant="inbox" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm')).toBeTruthy();
    expect(answers(call)).toEqual([]);
  });
});

describe('Run without asking (items 2 and 3)', () => {
  const reset = (safety = NO_SAFETY) =>
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, attention: [], chats: {}, safety, profiles: [{ id: 'personal', provider: 'claude' }] as unknown as Profile[] });

  it('W5 bug: in a project the Mac already confirmed, the chat sends confirmBypass (a released Mac refuses without it)', async () => {
    reset({ ...NO_SAFETY, bypassConfirmed: { p1: true } });
    const { call, conn } = host({ bypassConfirmed: { p1: true } as never });
    render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-button'));
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true }));
  });

  it('W5 bug: New chat in a confirmed project sends confirmBypass on session.create', async () => {
    reset({ ...NO_SAFETY, bypassConfirmed: { p1: true } });
    const { call, conn } = host({ bypassConfirmed: { p1: true } as never });
    render(<ConnContext.Provider value={conn}><NewChat projectId="p1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    await userEvent.type(screen.getByTestId('first-message'), 'go');
    await userEvent.click(screen.getByTestId('start-chat'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.create', expect.objectContaining({ projectId: 'p1', permissionMode: 'bypass', confirmBypass: true })));
  });

  it('confirmed once on this phone, the project never asks again (even before the Mac reports it)', async () => {
    reset();
    const { call, conn } = host();
    render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-button'));
    await userEvent.click(screen.getByTestId('mode-bypass'));
    await userEvent.click(screen.getByTestId('bypass-ok'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true }));
    await userEvent.click(await screen.findByTestId('mode-button'));
    await userEvent.click(screen.getByTestId('mode-ask'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.setMode', { id: 's1', mode: 'ask' }));
    await userEvent.click(await screen.findByTestId('mode-button'));
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    await waitFor(() => expect(call.mock.calls.filter((c) => c[0] === 'session.setMode' && (c[1] as { mode: string }).mode === 'bypass')).toHaveLength(2));
  });
});
