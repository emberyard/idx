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
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'session.phoneState', params: { sessionId: 's1' } }));
    expect(screen.queryByTestId('phone-chip')).toBeNull(); // IDX-1183 (R2A2): no phone chip on the header row
    const item = await phoneItem(user);
    expect(item).toHaveAttribute('aria-checked', 'true');
    await user.click(item);
    expect(client.calls).toContainEqual({ method: 'session.setPhoneAccess', params: { sessionId: 's1', enabled: false } });
    expect(store.getState().phone.s1).toEqual({ status: 'off' });
    expect(store.getState().phone.s1).toEqual({ status: 'off' });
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
    await waitFor(() => expect(screen.queryByTestId('phone-chip')).toBeNull()); // IDX-1183: its state is the menu row, never a chip
    expect(screen.queryByTestId('phone-connect')).toBeNull();
  });
  it('no connect button before the first reply', () => {
    renderWithIdx(<SessionHeader />, { state: state(false) });
    expect(screen.queryByTestId('phone-connect')).toBeNull();
  });
  it('IDX-1183 (R2A2): the claude.ai link is a menu row ("Open on your phone"), not a header chip', async () => {
    const client = createFakeHost({ 'session.phoneState': () => ({ status: 'on', url: 'https://claude.ai/code/abc' }) });
    const { user, store } = renderWithIdx(<SessionHeader />, { client, state: state() });
    await waitFor(() => expect(store.getState().phone.s1?.status).toBe('on'));
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    await user.click(within(await openGroup(user, 'More')).getByRole('menuitem', { name: /Open on your phone/ }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://claude.ai/code/abc');
  });
  it("IDX-1183 (R2A2): connecting and a failure are the description of the Allow phone access row (the reason is there), not a chip", async () => {
    const { user, store } = renderWithIdx(<SessionHeader />, { state: state() });
    act(() => store.setState({ phone: { s1: { status: 'error', error: 'not signed in to claude.ai' } as PhoneState } }));
    expect(screen.queryByTestId('phone-chip')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(within(await openGroup(user, 'More')).getByRole('menuitemcheckbox', { name: /Allow phone access/ })).toHaveTextContent('Failed: not signed in to claude.ai');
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
