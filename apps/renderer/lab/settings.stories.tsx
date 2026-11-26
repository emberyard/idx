import { useEffect } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { LabSettings, type SettingsLabMode, type SettingsLabPage } from './settingsLab';

const meta = { title: 'Screens/Settings' } satisfies Meta;
export default meta;
type Story = StoryObj;

const shot = (page: SettingsLabPage, mode: SettingsLabMode): Story => ({ render: () => <LabSettings page={page} mode={mode} /> });

/** Opens a section that shares a stored page, after the dialog has painted its own default. */
function watchLook(testId: string, heading: string): () => void {
  let tries = 0;
  let frame = 0;
  let stop = false;
  const tick = () => {
    if (stop) return;
    tries += 1;
    const title = document.querySelector('[data-settings-dialog] h1');
    if (title?.textContent === heading || tries >= 90) return;
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.click();
    frame = window.requestAnimationFrame(tick);
  };
  frame = window.requestAnimationFrame(tick);
  return () => { stop = true; window.cancelAnimationFrame(frame); };
}

function LimitsStory() {
  useEffect(() => watchLook('settings-nav-limits', 'Limits'), []);
  return <LabSettings page="notifications" mode="empty" />;
}

function VoiceStory() {
  useEffect(() => watchLook('settings-nav-voice', 'Voice'), []);
  return <LabSettings page="general" mode="empty" />;
}

export const CapabilitiesEmpty: Story = shot('capabilities', 'empty');
export const LimitsEmpty: Story = { render: () => <LimitsStory /> };
export const VoiceEmpty: Story = { render: () => <VoiceStory /> };
export const GeneralEmpty: Story = shot('general', 'empty');
export const GeneralFilled: Story = shot('general', 'filled');
export const GeneralError: Story = shot('general', 'error');
export const GeneralLong: Story = shot('general', 'long');
export const GeneralSearch: Story = shot('general', 'search');
export const GeneralSearchNone: Story = shot('general', 'search-none');

export const NotificationsEmpty: Story = shot('notifications', 'empty');
export const NotificationsFilled: Story = shot('notifications', 'filled');
export const NotificationsError: Story = shot('notifications', 'error');
export const NotificationsLong: Story = shot('notifications', 'long');
export const NotificationsSearch: Story = shot('notifications', 'search');
export const NotificationsSearchNone: Story = shot('notifications', 'search-none');

export const AppearanceEmpty: Story = shot('appearance', 'empty');
export const AppearanceFilled: Story = shot('appearance', 'filled');
export const AppearanceError: Story = shot('appearance', 'error');
export const AppearanceLong: Story = shot('appearance', 'long');
export const AppearanceSearch: Story = shot('appearance', 'search');
export const AppearanceSearchNone: Story = shot('appearance', 'search-none');

export const KeyboardEmpty: Story = shot('shortcuts', 'empty');
export const KeyboardFilled: Story = shot('shortcuts', 'filled');
export const KeyboardError: Story = shot('shortcuts', 'error');
export const KeyboardLong: Story = shot('shortcuts', 'long');
export const KeyboardSearch: Story = shot('shortcuts', 'search');
export const KeyboardSearchNone: Story = shot('shortcuts', 'search-none');

export const AccountsEmpty: Story = shot('profiles', 'empty');
export const AccountsFilled: Story = shot('profiles', 'filled');
export const AccountsError: Story = shot('profiles', 'error');
export const AccountsLong: Story = shot('profiles', 'long');
export const AccountsSearch: Story = shot('profiles', 'search');
export const AccountsSearchNone: Story = shot('profiles', 'search-none');

export const ConnectionsEmpty: Story = shot('connections', 'empty');
export const ConnectionsFilled: Story = shot('connections', 'filled');
export const ConnectionsError: Story = shot('connections', 'error');
export const ConnectionsLong: Story = shot('connections', 'long');
export const ConnectionsSearch: Story = shot('connections', 'search');
export const ConnectionsSearchNone: Story = shot('connections', 'search-none');

export const PhoneEmpty: Story = shot('phone', 'empty');
export const PhoneFilled: Story = shot('phone', 'filled');
export const PhoneError: Story = shot('phone', 'error');
export const PhoneLong: Story = shot('phone', 'long');
export const PhoneSearch: Story = shot('phone', 'search');
export const PhoneSearchNone: Story = shot('phone', 'search-none');
/** IDX-1356: the Mac prompt when a phone on this Wi-Fi asks to pair, and Settings ▸ Phone with phones turned away. */
export const PhoneFindRequest: Story = { render: () => <LabSettings page="phone" mode="filled" find="request" /> };
export const PhoneFindIgnored: Story = { render: () => <LabSettings page="phone" mode="filled" find="ignored" /> };
/** ticket 1356: Settings ▸ Phone as it first opens, with the Advanced fold closed. */
/** ticket 1364: the owner's Nightly beside the regular app: listening on this Wi-Fi on another port, Show QR code enabled. */
export const PhonePortMoved: Story = { render: () => <LabSettings page="phone" mode="filled" find="portMoved" folded /> };
/** ticket 1362: a Mac nobody configured: phone access on, encrypted, the QR near the top. */
export const PhoneOnByDefault: Story = { render: () => <LabSettings page="phone" mode="filled" find="defaultOn" folded /> };
/** ticket 1362: "Use IDX from your iPhone" in the sidebar footer (focused so its name shows). */
export const PhoneEntry: Story = { render: () => <LabSettings page="phone" mode="filled" find="entry" folded /> };
/** What it opens: Settings ▸ Phone, the one home for devices. */
export const PhoneFromSidebar: Story = { render: () => <LabSettings page="phone" mode="filled" find="sheet" folded /> };
export const PhoneFolded: Story = { render: () => <LabSettings page="phone" mode="filled" find="ignored" folded /> };

export const RulesEmpty: Story = shot('rules', 'empty');
export const RulesFilled: Story = shot('rules', 'filled');
export const RulesError: Story = shot('rules', 'error');
export const RulesLong: Story = shot('rules', 'long');
export const RulesSearch: Story = shot('rules', 'search');
export const RulesSearchNone: Story = shot('rules', 'search-none');

export const TrustEmpty: Story = shot('permissions', 'empty');
export const TrustFilled: Story = shot('permissions', 'filled');
export const TrustError: Story = shot('permissions', 'error');
export const TrustLong: Story = shot('permissions', 'long');
export const TrustSearch: Story = shot('permissions', 'search');
export const TrustSearchNone: Story = shot('permissions', 'search-none');

export const DataEmpty: Story = shot('data', 'empty');
export const DataFilled: Story = shot('data', 'filled');
export const DataError: Story = shot('data', 'error');
export const DataLong: Story = shot('data', 'long');
export const DataSearch: Story = shot('data', 'search');
export const DataSearchNone: Story = shot('data', 'search-none');

export const LabsEmpty: Story = shot('labs', 'empty');
export const LabsFilled: Story = shot('labs', 'filled');
export const LabsError: Story = shot('labs', 'error');
export const LabsLong: Story = shot('labs', 'long');
export const LabsSearch: Story = shot('labs', 'search');
export const LabsSearchNone: Story = shot('labs', 'search-none');

export const DiagnosticsEmpty: Story = shot('diagnostics', 'empty');
export const DiagnosticsFilled: Story = shot('diagnostics', 'filled');
export const DiagnosticsError: Story = shot('diagnostics', 'error');
export const DiagnosticsLong: Story = shot('diagnostics', 'long');
export const DiagnosticsSearch: Story = shot('diagnostics', 'search');
export const DiagnosticsSearchNone: Story = shot('diagnostics', 'search-none');

export const AboutEmpty: Story = shot('about', 'empty');
export const AboutFilled: Story = shot('about', 'filled');
export const AboutError: Story = shot('about', 'error');
export const AboutLong: Story = shot('about', 'long');
export const AboutSearch: Story = shot('about', 'search');
export const AboutSearchNone: Story = shot('about', 'search-none');
