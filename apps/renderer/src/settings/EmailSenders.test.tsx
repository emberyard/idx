import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EMAIL, EMAIL_COLORS } from '@idx/protocol/config-email';
import { colors, parseColor, rgbaToHex } from '@idx/tokens';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { EmailRows, EmailSendingRows } from './EmailRows';
import { HostSettingsProvider } from './row';
const NotificationsEmail = () => <HostSettingsProvider><EmailRows /><EmailSendingRows /></HostSettingsProvider>;

const S = EMAIL.copy.settings;

describe('IDX-933 email senders in Settings ▸ Notifications ▸ Email sending', () => {
  it('each sender shows its default for the domain; an own sender saves when you leave the box and the row reset brings the default back', async () => {
    let stored: Record<string, unknown> = { emailDomain: 'example.com' };
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<NotificationsEmail />, { client });
    await screen.findByTestId('bypass-email');
    const alerts = await screen.findByTestId('email-sender-alerts');
    await waitFor(() => expect(alerts).toHaveAttribute('placeholder', 'IDX Alerts <alerts@example.com>'));
    expect(screen.getByTestId('email-sender-activity')).toHaveAttribute('placeholder', 'IDX Activity <activity@example.com>');
    await user.type(alerts, 'Ops <ops@example.com>');
    expect(sets).toEqual([]);
    await user.tab();
    await waitFor(() => expect(sets.at(-1)).toEqual({ emailSenders: { alerts: 'Ops <ops@example.com>' } }));
    await user.click(await screen.findByRole('button', { name: /Reset to default: Sender for alerts/ }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ emailSenders: { alerts: undefined } }));
  });
  it('an address is saved when you leave the box; one that is not an address is refused', async () => {
    let stored: Record<string, unknown> = {};
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<NotificationsEmail />, { client });
    const box = await screen.findByTestId('bypass-email');
    await user.type(box, 'nobody');
    await user.tab();
    expect(screen.getByText(S.invalidAddress)).toBeInTheDocument();
    expect(sets).toEqual([]);
    await user.clear(box);
    await user.type(box, 'me@example.com{Enter}');
    await waitFor(() => expect(sets.at(-1)).toEqual({ bypassNoticeEmail: 'me@example.com' }));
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
