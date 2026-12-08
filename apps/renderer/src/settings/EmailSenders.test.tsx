import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EMAIL, EMAIL_COLORS } from '@idx/protocol/config-email';
import { colors, parseColor, rgbaToHex } from '@idx/tokens';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { EmailRows } from './EmailRows';
import { HostSettingsProvider } from './row';
const NotificationsEmail = () => <HostSettingsProvider><EmailRows /></HostSettingsProvider>;

const S = EMAIL.copy.settings;

describe('IDX-933 email senders in Settings ▸ Notifications ▸ Email sending', () => {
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
