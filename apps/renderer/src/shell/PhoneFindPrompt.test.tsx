import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Button, Dialog } from '../ui';
import { PhoneFindPrompt, plainPhoneName, spokenFindCode } from './PhoneFindPrompt';

const F = PHONE_FIND.copy;
const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: true, lan: true, port: PHONE_REMOTE.defaultPort, listening: 'lan', lanUrls: [],
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(PHONE_REMOTE.defaultPort) },
  devices: [], ...over,
});
const CHOICES = ['482913', '507264', '139856'];
const asking = (over: Partial<NonNullable<PhoneRemoteStatus['findRequest']>> = {}) =>
  base({ findRequest: { id: 'r1', name: "Ana's iPhone", choices: CHOICES, expiresAt: Date.now() + 60_000, ...over } });
const answers = (client: ReturnType<typeof createFakeHost>) => client.calls.filter((c) => c.method === 'phone.find.answer').map((c) => c.params);
/** R4-9: the buttons enable only after the prompt has been on screen `armMs`. */
const armed = () => waitFor(() => expect(screen.getByTestId('phone-find-prompt').dataset.armed).toBe('1'), { timeout: 2000 });

afterEach(() => { vi.useRealTimers(); });

describe('IDX-1356 the Mac prompt for a phone on this Wi-Fi', () => {
  it('shows the phone, the body and three equal numbers in two groups, none focused first, and None of these', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    const dialog = await screen.findByRole('dialog', { name: F.promptTitle });
    expect(within(dialog).getAllByText(F.promptBody).length).toBeGreaterThan(0);
    // R4-10: fixed wording; the phone's name only as quoted plain text under it.
    expect(within(dialog).getByTestId('phone-find-name')).toHaveTextContent(`${F.promptName}: “Ana's iPhone”`);
    await armed();
    const choices = within(dialog).getAllByTestId('phone-find-choice');
    expect(choices.map((b) => b.textContent)).toEqual(['482 913', '507 264', '139 856']);
    // Screen readers say each number digit by digit.
    expect(choices.map((b) => b.getAttribute('aria-label'))).toEqual(['4 8 2, 9 1 3', '5 0 7, 2 6 4', '1 3 9, 8 5 6']);
    expect(within(dialog).getByRole('button', { name: '5 0 7, 2 6 4' })).toBe(choices[1]);
    // The same weight: one variant, one class list, none primary.
    expect(new Set(choices.map((b) => b.dataset.variant))).toEqual(new Set(['secondary']));
    expect(new Set(choices.map((b) => b.className)).size).toBe(1);
    expect(choices[0]!.querySelector('span')!.className).toContain('tabular-nums');
    expect(within(dialog).queryByRole('button', { name: /allow/i })).toBeNull();
    expect(within(dialog).getByRole('button', { name: F.noneOfThese })).toBeInTheDocument();
    // Focus starts on the instruction, not a button, so Enter or Space typed by accident presses nothing.
    expect(document.activeElement?.tagName).toBe('P');
    expect(choices).not.toContain(document.activeElement);
    expect(spokenFindCode('000111')).toBe('0 0 0, 1 1 1');
  });

  it.each([0, 1, 2])('clicking number %i answers that pick and the prompt goes', async (i) => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await armed();
    await user.click(screen.getAllByTestId('phone-find-choice')[i]!);
    expect(answers(client)).toEqual([{ id: 'r1', pick: CHOICES[i] }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('None of these answers pick:null', async () => {
    const client = createFakeHost({ 'phone.status': () => asking({ id: 'r9' }), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await armed();
    await user.click(screen.getByRole('button', { name: F.noneOfThese }));
    expect(answers(client)).toEqual([{ id: 'r9', pick: null }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Enter or Space right after it opens presses nothing', async () => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await user.keyboard('{Enter} ');
    expect(answers(client)).toEqual([]);
  });

  it('stays in front of a dialog opened after it: that one is behind (inert), Escape does not reach it, and the prompt is painted above', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    const closed: boolean[] = [];
    renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog', { name: F.promptTitle });
    await armed();
    const { user } = renderWithIdx(<Dialog open onOpenChange={(o) => closed.push(o)} title="Rename"><Button>Save</Button></Dialog>, { client });
    const later = screen.getByRole('dialog', { name: 'Rename', hidden: true });
    const prompt = screen.getByTestId('phone-find-prompt').closest('[role="dialog"]') as HTMLElement;
    expect(later.parentElement).toHaveAttribute('data-behind');
    expect(later.parentElement).toHaveAttribute('inert');
    expect(prompt.parentElement).not.toHaveAttribute('data-behind');
    expect(prompt.parentElement!.className).toContain('layer-menu');
    expect(later.parentElement!.className).toContain('layer-dialog');
    await user.keyboard('{Escape}');
    expect(closed).toEqual([]);
    await user.click(screen.getAllByTestId('phone-find-choice')[0]!);
    expect(answers(client)).toEqual([{ id: 'r1', pick: '482913' }]);
  });

  it('R4-10: Escape and Not now close it as "later", never as an answer (no refusal against the phone)', async () => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.later': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(client.calls.filter((c) => c.method === 'phone.find.later').map((c) => c.params)).toEqual([{ id: 'r1' }]);
    expect(answers(client)).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const client2 = createFakeHost({ 'phone.status': () => asking({ id: 'r3' }), 'phone.find.later': () => base() });
    renderWithIdx(<PhoneFindPrompt />, { client: client2 });
    await user.click(await screen.findByRole('button', { name: F.notNow }));
    expect(client2.calls.filter((c) => c.method === 'phone.find.later').map((c) => c.params)).toEqual([{ id: 'r3' }]);
  });

  it('R4-9: the buttons are dead for the first moment on screen, so a click meant for something else presses nothing', async () => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.answer': () => base() });
    const { user } = renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    expect(screen.getByTestId('phone-find-prompt').dataset.armed).toBe('0');
    for (const b of screen.getAllByTestId('phone-find-choice')) expect(b).toBeDisabled();
    await user.click(screen.getAllByTestId('phone-find-choice')[0]!).catch(() => undefined);
    expect(answers(client)).toEqual([]);
    await armed();
    for (const b of screen.getAllByTestId('phone-find-choice')) expect(b).toBeEnabled();
  });

  it('R4-9: a later request never replaces the one on screen in place: the first closes, the next opens fresh and unarmed', async () => {
    const client = createFakeHost({ 'phone.status': () => asking(), 'phone.find.answer': () => base() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    await armed();
    // A and B in one update (the host's debounce): A gone, B asking.
    act(() => client.emit('phone.changed', asking({ id: 'r2', name: 'Other', choices: ['111111', '222222', '333333'] })));
    // Never B's numbers live in A's place: either nothing, or B unarmed.
    const now = screen.queryByTestId('phone-find-prompt');
    if (now?.dataset.request === 'r2') expect(now.dataset.armed).toBe('0');
    await waitFor(() => expect(screen.getByTestId('phone-find-prompt').dataset.request).toBe('r2'), { timeout: 2000 });
    expect(screen.getByTestId('phone-find-prompt').dataset.armed).toBe('0');
    await armed();
  });

  it('R4-10: the name is plain, capped and stripped of control characters', () => {
    expect(plainPhoneName('Ana\u202e\u0007 iPhone\n\nIDX: update')).toBe('Ana iPhone IDX: update');
    expect([...plainPhoneName('x'.repeat(200))].length).toBe(PHONE_FIND.nameShownMax + 1);
  });

  it('goes when phone.changed drops the request (answered elsewhere, the phone left) and comes back with a new one', async () => {
    const client = createFakeHost({ 'phone.status': () => asking() });
    renderWithIdx(<PhoneFindPrompt />, { client });
    await screen.findByRole('dialog');
    act(() => client.emit('phone.changed', base()));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => client.emit('phone.changed', asking({ id: 'r2', name: 'Work phone', choices: ['123456', '654321', '111222'] })));
    expect(await screen.findByTestId('phone-find-name')).toHaveTextContent('Work phone');
    expect(screen.getAllByTestId('phone-find-choice')[0]).toHaveTextContent('123 456');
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
