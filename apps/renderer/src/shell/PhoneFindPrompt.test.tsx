import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { PhoneFindPrompt, spokenFindCode } from './PhoneFindPrompt';

const F = PHONE_FIND.copy;
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: true, lan: true, port: PHONE_REMOTE.defaultPort, listening: 'lan', lanUrls: [],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const asking = (over: Partial<NonNullable<PhoneRemoteStatus['findRequest']>> = {}) =>
  base({ findRequest: { id: 'r1', name: "Ana's iPhone", code: '482913', expiresAt: Date.now() + 60_000, ...over } });

afterEach(() => { vi.useRealTimers(); });

describe('IDX-1356 the Mac prompt for a phone on this Wi-Fi', () => {
  it('shows the phone, the code in two groups, the body and Allow / Not this phone', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    const dialog = await screen.findByRole('dialog', { name: F.promptTitle("Ana's iPhone") });
    const code = within(dialog).getByTestId('phone-find-code');
    expect(code).toHaveTextContent(/^482 913$/);
    expect(code).toHaveAttribute('aria-label', '4 8 2, 9 1 3');
    expect(code.className).toContain('tabular-nums');
    expect(within(dialog).getByText(F.promptBody)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: F.allow })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: F.notThisPhone })).toBeInTheDocument();
    // Focus starts on the code, so Enter or Space typed by accident presses nothing.
    expect(document.activeElement).toBe(code);
    expect(spokenFindCode('000111')).toBe('0 0 0, 1 1 1');
  });

  it('Allow answers allow:true and the prompt goes', async () => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await user.click(await screen.findByRole('button', { name: F.allow }));
    expect(client.calls.filter((c) => c.method === 'phone.find.answer').map((c) => c.params)).toEqual([{ id: 'r1', allow: true }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Not this phone answers allow:false', async () => {
    const client = createFakeHost({ 'phone.status': () => asking({ id: 'r9' }), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await user.click(await screen.findByRole('button', { name: F.notThisPhone }));
    expect(client.calls.filter((c) => c.method === 'phone.find.answer').map((c) => c.params)).toEqual([{ id: 'r9', allow: false }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Escape and a click on the scrim answer nothing and keep the prompt', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    const scrim = document.querySelector('[data-dialog-scrim]');
    if (scrim) await user.click(scrim as HTMLElement);
    expect(client.calls.some((c) => c.method === 'phone.find.answer')).toBe(false);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('goes when phone.changed drops the request (answered elsewhere, the phone left) and comes back with a new one', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    act(() => client.emit('phone.changed', base()));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => client.emit('phone.changed', asking({ id: 'r2', name: 'Work phone', code: '123456' })));
    expect(await screen.findByRole('dialog', { name: F.promptTitle('Work phone') })).toBeInTheDocument();
    expect(screen.getByTestId('phone-find-code')).toHaveTextContent('123 456');
  });

  it('goes at expiresAt even when no event comes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = createFakeHost({ 'phone.status': () => asking({ expiresAt: Date.now() + 5_000 }) });
    renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('is never rendered without a request', async () => {
    const client = createFakeHost({ 'phone.status': () => base() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'phone.status')).toBe(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('phone-find-prompt')).toBeNull();
    // An expired request from the host is not shown either.
    act(() => client.emit('phone.changed', asking({ expiresAt: Date.now() - 1 })));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
