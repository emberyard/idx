import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PhoneState } from '../host/rpc';
import { openGroup } from '../test/chatMenu';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from './SessionHeader';

const state = (started = true) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Fix', ...(started ? { providerSessionId: 'prov-1' } : {}) }) },
});
const phoneItem = async (user: ReturnType<typeof renderWithIdx>['user']) => {
  await user.click(screen.getByRole('button', { name: 'More chat actions' }));
  // ticket 632: phone rows are under More ▸.
  return within(await openGroup(user, 'More')).getByRole('menuitemcheckbox', { name: /Allow phone access/ });
};

describe('ticket 63: phone access in the chat header', () => {
  it('loads the state on mount; the menu item is checked while on and toggles via session.setPhoneAccess', async () => {
    const client = createFakeHost({ 'session.phoneState': () => ({ status: 'on', url: 'https://claude.ai/code/abc' }), 'session.setPhoneAccess': () => ({ status: 'off' }) });
    const { user, store } = renderWithIdx(<SessionHeader />, { client, state: state() });
    expect(await screen.findByTestId('phone-chip')).toHaveTextContent('Phone');
    expect(client.calls).toContainEqual({ method: 'session.phoneState', params: { sessionId: 's1' } });
    const item = await phoneItem(user);
    expect(item).toHaveAttribute('aria-checked', 'true');
    await user.click(item);
    expect(client.calls).toContainEqual({ method: 'session.setPhoneAccess', params: { sessionId: 's1', enabled: false } });
    expect(store.getState().phone.s1).toEqual({ status: 'off' });
    expect(screen.queryByTestId('phone-chip')).toBeNull();
  });
  // ticket 632 (H5): off shows nothing in the header; the chat menu's "Allow phone access" turns it on, then the chip appears.
  it('off: nothing in the header; the menu item turns it on for this chat and the chip appears', async () => {
    const client = createFakeHost({ 'session.phoneState': () => ({ status: 'off' }), 'session.setPhoneAccess': () => ({ status: 'on', url: 'https://claude.ai/code/abc' }) });
    const { user } = renderWithIdx(<SessionHeader />, { client, state: state() });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.phoneState')).toBe(true));
    expect(screen.queryByTestId('phone-connect')).toBeNull();
    expect(screen.queryByTestId('phone-chip')).toBeNull();
    await user.click(await phoneItem(user));
    expect(client.calls).toContainEqual({ method: 'session.setPhoneAccess', params: { sessionId: 's1', enabled: true } });
    expect(await screen.findByTestId('phone-chip')).toHaveTextContent('Phone on');
    expect(screen.queryByTestId('phone-connect')).toBeNull();
  });
  it('no connect button before the first reply', () => {
    renderWithIdx(<SessionHeader />, { state: state(false) });
    expect(screen.queryByTestId('phone-connect')).toBeNull();
  });
  it('the chip opens the claude.ai link in the browser', async () => {
    const client = createFakeHost({ 'session.phoneState': () => ({ status: 'on', url: 'https://claude.ai/code/abc' }) });
    const { user } = renderWithIdx(<SessionHeader />, { client, state: state() });
    await user.click(await screen.findByTestId('phone-chip'));
    expect(pm().openExternal).toHaveBeenCalledWith('https://claude.ai/code/abc');
  });
  it("follows 'phone' state: connecting is dimmed, error is a warning with the reason in its tooltip", () => {
    const { store } = renderWithIdx(<SessionHeader />, { state: state() });
    const set = (phone: PhoneState) => act(() => store.setState({ phone: { s1: phone } }));
    set({ status: 'connecting' });
    expect(screen.getByTestId('phone-chip')).toHaveClass('text-subtle-foreground');
    expect(screen.getByTestId('phone-chip')).toBeDisabled();
    set({ status: 'error', error: 'not signed in to claude.ai' });
    expect(screen.getByTestId('phone-chip')).toHaveClass('text-warning-foreground');
    expect(screen.getByTestId('phone-chip')).toHaveAttribute('title', 'Phone access failed: not signed in to claude.ai');
  });
  // ticket 632: the chat menu lists only what can work now; before the first reply there is no phone row.
  it('a chat that has not started: no phone row, and nothing is asked of the host', async () => {
    const { user, client } = renderWithIdx(<SessionHeader />, { state: state(false) });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(within(await openGroup(user, 'More')).queryByRole('menuitemcheckbox', { name: /Allow phone access/ })).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.phoneState')).toBe(false);
  });
  it('fallback: "Continue on phone via terminal" hands the chat to a terminal with Remote Control on', async () => {
    const { user, store } = renderWithIdx(<SessionHeader />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    await user.click(within(await openGroup(user, 'More')).getByRole('menuitem', { name: /Continue on phone via terminal/ }));
    const confirm = await screen.findByRole('button', { name: 'Open in terminal' });
    await user.click(confirm);
    expect(store.getState().terminals.p1?.at(-1)?.launch).toEqual({ type: 'claude-handoff', sessionId: 's1', remoteControl: true });
  });
});
