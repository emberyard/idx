import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Composer } from '../src/composer/Composer';
import { openModelTray, trayRow } from '../src/test/modelTray';
import { bootJourney, until, type Journey } from './harness';

// IDX-1635 step 2, journey 1 (IDX-1671 class): a chat set to Opus, a /compact row, a reply that asked Opus but ran on Fable. The person picks a
// model in the real picker: the chip names the pick (not the model that last answered), the host holds the pick, and the next send uses it.
let j: Journey;
beforeEach(async () => { j = await bootJourney(); });
afterEach(async () => { await j.close(); });

const chipText = () => screen.getByRole('button', { name: /^Model:/ }).querySelector('[data-picker-label]')!.textContent ?? '';

describe('journey: pick a model after a /compact row', () => {
  it('the chip names the chosen model after a compact + a fallback reply, and the next send runs on it', async () => {
    const chat = await j.newChat({ model: 'opus' });
    await j.send('hi');
    await until('first reply', () => j.store.getState().messages[chat.id]?.some((m) => m.role === 'assistant'));
    const driver = j.drivers.at(-1)!;
    await j.send('!ctx2'); // the fake CLI's /compact: a "Context compacted" row
    await until('compact row', () => j.store.getState().messages[chat.id]?.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'compact')));
    // The reply after the compact asked Opus and ran on Fable (an auto-shorten / fallback), as the real CLI reports it.
    driver.events.emit('message', { id: 'ran-1', sessionId: chat.id, role: 'system', ts: Date.now() + 5, parts: [{ type: 'usage', inputTokens: 10, outputTokens: 5, durationMs: 9, costUsd: null, totalCostUsd: null, totalTokens: 15, model: 'claude-fable-5-2', requestedModel: 'opus' }] } as never);
    await until('ran-on-fable reply stored', () => j.store.getState().messages[chat.id]?.some((m) => m.id === 'ran-1'));

    j.mount(<Composer />);
    await until('chip', () => screen.queryByRole('button', { name: /^Model:/ }));
    await until('chip names the chat\'s model (not the one that answered)', () => chipText().includes('Opus 5.5') && !chipText().includes('Fable'));

    const tray = await openModelTray(j.user);
    await j.user.click(trayRow(tray, 'Fable 5.2'));
    await until('pick reached the host', () => driver.calls.some((c) => c.method === 'setModel' && c.args[0] === 'fable') || undefined);
    expect((await j.hostChat(chat.id)).model).toBe('fable');
    await until('chip names the pick', () => chipText().includes('Fable 5.2'));

    // Now pick Opus again: the last reply ran on Fable, and the chip must still follow the pick.
    const tray2 = await openModelTray(j.user);
    await j.user.click(trayRow(tray2, 'Opus 5.5'));
    await until('chip names opus again', () => chipText().includes('Opus 5.5'));
    expect(chipText()).not.toContain('Fable');
    expect((await j.hostChat(chat.id)).model).toBe('opus');
    // the next send goes out on the pick
    const sentBefore = driver.calls.length;
    await j.send('next');
    await until('next reply', () => j.store.getState().messages[chat.id]?.some((m) => m.parts.some((p) => p.type === 'text' && p.text.includes('echo: next'))));
    const after = driver.calls.slice(sentBefore).filter((c) => c.method === 'setModel');
    expect(after.every((c) => c.args[0] === 'opus'), 'no later call moved the model off the pick').toBe(true);
    expect(chipText()).toContain('Opus 5.5');
  });
});
