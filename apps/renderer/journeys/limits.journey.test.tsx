import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITY_COPY, MODEL_SWITCHER } from '#config';
import { LIMIT_SIM_LINES } from '@idx/protocol/config-limit-continue';
import { Composer } from '../src/composer/Composer';
import fixture from '../../../packages/protocol/fixtures/real-cli/claude-limit-lines.json';
import { bootJourney, until, type Journey } from './harness';

// IDX-1635 step 2, journeys 2 and 3 (IDX-1672 and IDX-1647/1648 classes). Real host, real limit service and account service, real picker.
const { lines } = fixture as { lines: { id: string; class: string; text: string }[] };
const FABLE = lines.find((l) => l.id === 'model-only-fable')!;

const HOUR = 3_600_000;
const resetS = (days: number) => Math.round((Date.now() + days * 24 * HOUR) / 1000);
/** The real model-only sentence with its date moved to `days` from now (same words, Calcutta clock), and that instant in epoch seconds. */
function fableSentence(days: number): { text: string; at: number } {
  const ist = new Date(Date.now() + days * 24 * HOUR + 5.5 * HOUR);
  const instant = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 3, 30) - 5.5 * HOUR;
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][ist.getUTCMonth()]!;
  const text = FABLE.text.replace(/resets [A-Z][a-z]{2} \d+ at 3:30am/, `resets ${mon} ${ist.getUTCDate()} at 3:30am`);
  expect(text, 'the real sentence kept its shape').not.toBe('');
  return { text, at: instant / 1000 };
}
let j: Journey;
beforeEach(async () => { j = await bootJourney(); });
afterEach(async () => { await j.close(); delete LIMIT_SIM_LINES['claude real journey-fable']; });

// ticket 1707: the account control is the Account picker word; its figure is the plan figure in the folder row above the box.
const accountChip = () => document.querySelector<HTMLElement>('[data-picker="account"]');
const chipFigure = () => document.querySelector('[data-figure="plan"]')?.textContent ?? '';
const openMenu = async () => { await j.user.click(await until('account chip', accountChip)); return until('account menu', () => document.querySelector<HTMLElement>('[data-account-menu]')); };
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-account-row="${id}"]`);

describe('journey: a one-model cap notice arrives', () => {
  it('the account row and the chip both say 27% left, with a quiet Fable note and never "Limit reached"', async () => {
    await j.addAccount('Work');
    const chat = await j.newChat({ model: 'fable' });
    const own = chat.profileId;
    await j.send('hi');
    await until('first reply', () => j.store.getState().messages[chat.id]?.some((m) => m.role === 'assistant'));
    // the CLI's own report: all-models window at 73% (27% left), the Fable window full
    const { text, at } = fableSentence(3);
    j.report(0, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.73, resetsAt: at, unifiedWindows: { seven_day: { utilization: 0.73, resetsAt: at }, seven_day_model_fable: { utilization: 1, resetsAt: at } } });
    // then the real sentence the CLI printed, through the real limit service
    LIMIT_SIM_LINES['claude real journey-fable'] = { text, spoken: true };
    await j.send('!limit claude real journey-fable');
    await until('limit notice in the chat', () => j.store.getState().messages[chat.id]?.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'limit')));
    expect((await j.hostChat(chat.id)).profileId, 'a one-model cap never moves the chat to another account').toBe(own);

    j.mount(<Composer />);
    await until('chip shows the all-models figure', () => chipFigure().includes('27%'));
    expect(accountChip()!.textContent).not.toContain(MODEL_SWITCHER.copy.account.reached);
    await openMenu();
    const row = rowOf(own)!;
    expect(row, 'the chat\'s account has a row').not.toBeNull();
    expect(row.textContent).not.toContain(MODEL_SWITCHER.copy.account.reached);
    expect(row.querySelector('[data-account-left]')!.textContent).toContain('27%');
    expect(row.querySelector('[data-account-model-cap]')?.textContent).toMatch(/^Fable limit reached/);
    expect(chipFigure(), 'chip and row say the same figure').toContain(row.querySelector('[data-account-left]')!.textContent!.match(/\d+%/)![0]);
    // and the other account is free to choose (a model cap never blocks choosing)
    expect(within(row.closest('[data-account-menu]') as HTMLElement).getAllByRole('radio').length).toBeGreaterThanOrEqual(2);
  });
});

describe('journey: switch the chat to another account', () => {
  it('limit figures follow the account that reported them, even when the old CLI process reports late', async () => {
    const work = await j.addAccount('Work');
    const chat = await j.newChat({ model: 'opus' });
    const personal = chat.profileId;
    await j.send('hi');
    await until('first reply', () => j.store.getState().messages[chat.id]?.some((m) => m.role === 'assistant'));
    const at = resetS(2);
    j.report(0, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.73, resetsAt: at, unifiedWindows: { seven_day: { utilization: 0.73, resetsAt: at } } });

    j.mount(<Composer />);
    await until('chip shows the own account', () => chipFigure().includes('27%'));
    await openMenu();
    await j.user.click(rowOf(work.id)!);
    await j.user.click(await screen.findByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    await until('chat is on Work', () => j.store.getState().sessions[chat.id]?.profileId === work.id);
    expect((await j.hostChat(chat.id)).profileId).toBe(work.id);

    // the old process (Personal) reports late; the new one (Work) answers with its own figure
    j.report(0, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.99, resetsAt: at, unifiedWindows: { seven_day: { utilization: 0.99, resetsAt: at } } });
    await j.send('after the switch');
    await until('a driver for Work', () => j.drivers.length > 1 || undefined);
    const atWork = resetS(5);
    j.report(j.drivers.length - 1, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.10, resetsAt: atWork, unifiedWindows: { seven_day: { utilization: 0.10, resetsAt: atWork } } });

    await until('chip follows the new account (90% left)', () => chipFigure().includes('90%'));
    expect(accountChip()!.getAttribute('aria-label')).toContain('Work');
    await openMenu();
    expect(rowOf(work.id)!.querySelector('[data-account-left]')!.textContent, 'Work row: Work\'s own figure').toContain('90%');
    const personalRow = rowOf(personal)!.querySelector('[data-account-left]')!.textContent!;
    expect(personalRow, 'Personal row never shows Work\'s figure').not.toContain('90%');
    expect(rowOf(work.id)!.querySelector('[data-account-left]')!.textContent, 'the old process\'s late 99% report is not Work\'s').not.toMatch(/^(1|27)% left/);
  });
});
