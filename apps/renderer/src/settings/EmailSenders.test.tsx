import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { EMAIL, EMAIL_COLORS } from '@idx/protocol/config-email';
import { colors, parseColor, rgbaToHex } from '@idx/tokens';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { BypassKinds } from './BypassKinds';
import { EmailRows } from './EmailRows';
const BypassHeldList = () => <><BypassKinds /><EmailRows /></>;

const S = EMAIL.copy.settings;

describe('IDX-933 email senders in Settings ▸ Bypass', () => {
  it('each sender shows its default for the domain; an own sender saves on Save and Reset brings the default back', async () => {
    let stored: Record<string, unknown> = { emailDomain: 'example.com' };
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<BypassHeldList />, { client });
    await screen.findByTestId('bypass-email');
    await user.click(document.querySelector('[data-advanced-toggle="bypass-email-advanced"]') as HTMLElement);
    const alerts = await screen.findByTestId('email-sender-alerts');
    expect(alerts).toHaveAttribute('placeholder', 'IDX Alerts <alerts@example.com>');
    expect(screen.getByTestId('email-sender-activity')).toHaveAttribute('placeholder', 'IDX Activity <activity@example.com>');
    await user.type(alerts, 'Ops <ops@example.com>');
    expect(sets).toEqual([]);
    await user.click(within(alerts.closest('form') as HTMLElement).getByRole('button', { name: BYPASS_HELD.copy.emailSave }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ emailSenders: { alerts: 'Ops <ops@example.com>' } }));
    await user.click(await screen.findByRole('button', { name: S.reset }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ emailSenders: { alerts: undefined } }));
  });
});

describe('IDX-933 email colours follow the app', () => {
  const hex = (c: string) => rgbaToHex(parseColor(c)).toLowerCase();
  const pairs: Array<[keyof typeof EMAIL_COLORS.light, keyof typeof colors.light]> = [
    ['page', 'background'], ['card', 'card'], ['ink', 'foreground'], ['strong', 'foreground-strong'], ['muted', 'muted-foreground'],
    ['subtle', 'subtle-foreground'], ['border', 'border'], ['button', 'primary'], ['buttonInk', 'primary-foreground'], ['link', 'focus-text'],
    ['urgent', 'error-foreground'], ['notable', 'attn-needs-foreground'], ['notableBar', 'attn-needs'], ['good', 'success-foreground'],
  ];
  it('light uses the app’s light tokens', () => {
    for (const [mail, app] of pairs) expect([mail, EMAIL_COLORS.light[mail]]).toEqual([mail, hex(colors.light[app])]);
  });
  it('dark uses the app’s dark tokens (solid ones; tints are flattened onto the card)', () => {
    for (const [mail, app] of pairs.filter(([m]) => !['page', 'border'].includes(m))) expect([mail, EMAIL_COLORS.dark[mail]]).toEqual([mail, hex(colors.dark[app])]);
  });
});
