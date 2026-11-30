import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DANGER_DIALOGS, bypassConfirmedFor, phoneStartMode } from '@idx/protocol/config';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { BypassOnce, ModeBadge, bypassNoticeDismissed, dismissBypassNotice } from './parts/ui';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';
import { forgetBypassConfirms } from '@idx/phone-core';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FACTS = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const safetyReply = (over: Partial<typeof FACTS> = {}) => ({ ...FACTS, alwaysBypass: false, alwaysBypassIntroduced: false, imported: true, ...over });

/** A fake host: answers safety.get, session.create / setMode and the chat's message loads. */
function host(over: Partial<typeof FACTS> = {}) {
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'safety.get') return safetyReply(over);
    if (method === 'session.create') return session({ id: 'new', permissionMode: params.permissionMode as Session['permissionMode'] });
    if (method === 'session.setMode') return session({ permissionMode: params.mode as Session['permissionMode'] });
    if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
    return {};
  });
  return { call, conn: { call } as unknown as Connection };
}
const reset = (over: Partial<ReturnType<typeof usePhone.getState>> = {}) =>
  usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, attention: [], chats: {}, safety: NO_SAFETY, profiles: [{ id: 'personal', provider: 'claude' }] as unknown as Profile[], ...over });

afterEach(() => { cleanup(); forgetBypassConfirms(); window.location.hash = ''; window.localStorage.clear(); });

describe('Bypass from the phone (IDX-679): rules shared with the desktop', () => {
  it('asks once per project; Always use Bypass and the Full level never ask', () => {
    expect(bypassConfirmedFor(FACTS, 'p1')).toBe(false);
    expect(bypassConfirmedFor({ ...FACTS, bypassConfirmed: { p1: true } }, 'p1')).toBe(true);
    expect(bypassConfirmedFor({ ...FACTS, bypassConfirmed: { p1: true } }, 'p2')).toBe(false);
    expect(bypassConfirmedFor({ ...FACTS, alwaysBypass: true }, 'p2')).toBe(true);
    expect(bypassConfirmedFor({ ...FACTS, trustByProject: { p2: 'full' } }, 'p2')).toBe(true);
  });

  it('a new chat starts in the project default; a mode a phone cannot use, or an unconfirmed Bypass, becomes Ask', () => {
    const allowed = ['ask', 'accept-edits', 'plan', 'bypass'];
    expect(phoneStartMode(FACTS, 'p1', allowed)).toBe('ask');
    expect(phoneStartMode({ ...FACTS, trustByProject: { p1: 'full' } }, 'p1', allowed)).toBe('bypass');
    expect(phoneStartMode({ ...FACTS, alwaysBypass: true }, 'p1', allowed)).toBe('bypass');
    expect(phoneStartMode({ ...FACTS, defaultMode: 'plan' }, 'p1', allowed)).toBe('plan');
    expect(phoneStartMode({ ...FACTS, defaultMode: 'auto' }, 'p1', allowed)).toBe('ask');
    expect(phoneStartMode({ ...FACTS, defaultMode: 'bypass' }, 'p1', allowed)).toBe('ask');
  });
});

describe('Bypass on the phone screens', () => {
  it('New chat: choosing Bypass shows the desktop confirmation first; Cancel leaves the mode; Confirm starts the chat with the confirmation', async () => {
    reset();
    const { call, conn } = host();
    render(<ConnContext.Provider value={conn}><NewChat projectId="p1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(screen.getByTestId('bypass-confirm')).toHaveTextContent(DANGER_DIALOGS.bypass.body);
    await userEvent.click(screen.getByTestId('bypass-cancel'));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    expect(screen.getByTestId('mode-ask')).toHaveAttribute('aria-pressed', 'true');
    expect(call).not.toHaveBeenCalledWith('session.create', expect.anything());

    await userEvent.click(screen.getByTestId('mode-bypass'));
    await userEvent.click(screen.getByTestId('bypass-ok'));
    expect(screen.getByTestId('mode-bypass')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.type(screen.getByTestId('first-message'), 'go');
    await userEvent.click(screen.getByTestId('start-chat'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.create', expect.objectContaining({ projectId: 'p1', permissionMode: 'bypass', confirmBypass: true })));
  });

  it('New chat: a project already confirmed (or at Full access) switches straight away and still sends the flag the Mac checks (IDX-1343)', async () => {
    reset({ safety: { ...NO_SAFETY, bypassConfirmed: { p1: true } } });
    const { call, conn } = host({ bypassConfirmed: { p1: true } as never });
    render(<ConnContext.Provider value={conn}><NewChat projectId="p1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
    await userEvent.type(screen.getByTestId('first-message'), 'go');
    await userEvent.click(screen.getByTestId('start-chat'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.create', expect.objectContaining({ permissionMode: 'bypass' })));
    expect(call.mock.calls.find((c) => c[0] === 'session.create')?.[1]).toHaveProperty('confirmBypass', true);
  });

  it('New chat starts in the project default (Full access = Bypass)', async () => {
    reset({ safety: { ...NO_SAFETY, trustByProject: { p1: 'full' } } });
    const { conn } = host({ trustByProject: { p1: 'full' } as never });
    render(<ConnContext.Provider value={conn}><NewChat projectId="p1" /></ConnContext.Provider>);
    await waitFor(() => expect(screen.getByTestId('mode-bypass')).toHaveAttribute('aria-pressed', 'true'));
  });

  it('Chat: switching to Bypass asks, then calls session.setMode with the confirmation, and the mode control stays ink (IDX-1211)', async () => {
    reset();
    const { call, conn } = host();
    render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-button'));
    expect(screen.queryByTestId('mode-auto')).toBeNull();
    await userEvent.click(screen.getByTestId('mode-bypass'));
    expect(call).not.toHaveBeenCalledWith('session.setMode', expect.anything());
    await userEvent.click(screen.getByTestId('bypass-ok'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true }));
    await waitFor(() => expect(usePhone.getState().sessions.s1?.permissionMode).toBe('bypass'));
    const button = await screen.findByTestId('mode-button');
    expect(button).toHaveTextContent('Run without asking');
    expect(button.querySelector('.word-danger')).toBeNull();
    expect(button.className).not.toMatch(/mode-danger|danger/);
  });

  it('Chat: an already-confirmed project switches without asking', async () => {
    reset({ safety: { ...NO_SAFETY, bypassConfirmed: { p1: true } } });
    const { call, conn } = host({ bypassConfirmed: { p1: true } as never });
    render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('mode-button'));
    await userEvent.click(screen.getByTestId('mode-bypass'));
    // IDX-1343 (W5): no prompt, and the flag a released Mac checks on every call (it refused the call without it).
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.setMode', { id: 's1', mode: 'bypass', confirmBypass: true }));
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
  });
});

describe('mode badge', () => {
  it('shows only when the chat differs from its project default, except Bypass which is always there, in ink (IDX-1211)', () => {
    reset();
    const { rerender } = render(<ModeBadge mode="ask" projectId="p1" />);
    expect(screen.queryByTestId('mode-badge')).toBeNull();
    rerender(<ModeBadge mode="bypass" projectId="p1" />);
    expect(screen.getByTestId('mode-badge')).toHaveTextContent('Run without asking');
    expect(screen.getByTestId('mode-badge')).not.toHaveClass('tag-danger');
    usePhone.setState({ safety: { ...NO_SAFETY, alwaysBypass: true } });
    rerender(<ModeBadge mode="bypass" projectId="p1" />);
    expect(screen.getByTestId('mode-badge')).not.toHaveClass('tag-danger');
  });
});

describe('Bypass stays ink and the notice is per project (IDX-1193)', () => {
  it('the new-chat mode chips, including Bypass, never take the danger chip', async () => {
    reset();
    useV2.setState({ on: false, checked: true });
    const { conn } = host();
    render(<ConnContext.Provider value={conn}><NewChat projectId="p1" /></ConnContext.Provider>);
    const chip = await screen.findByTestId('mode-bypass');
    expect(chip.className).not.toMatch(/chip-danger|word-danger|mode-danger/);
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
  });

  it('the notice names Bypass, shares the composer side pad, and closing it is per project', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
    expect(css).toMatch(/\.bypass-once \{[^}]*margin-left:\s*var\(--pad-x-left\)/);
    expect(css).toMatch(/\.bypass-once \{[^}]*margin-right:\s*var\(--pad-x-right\)/);
    expect(css).toMatch(/\.composer \{[^}]*padding:[^;]*var\(--pad-x-right\)[^;]*var\(--pad-x-left\)/);
    render(<BypassOnce held={undefined} onDismiss={() => undefined} />);
    expect(screen.getByTestId('bypass-asks').textContent).toMatch(/^Run without asking is on\./);
    dismissBypassNotice('p1');
    expect(bypassNoticeDismissed('p1')).toBe(true);
    expect(bypassNoticeDismissed('p2')).toBe(false);
    expect(window.localStorage.getItem('idx.phone.bypassNoticeDismissed')).toBeNull();
  });
});
