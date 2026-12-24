import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking, StyleSheet } from 'react-native';
import { contrast, parseColor } from '@idx/tokens';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { CLI_MARK, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { CliMark } from '../src/ui';
import { Sheet } from '../src/chat/Sheet';
import { PairScreen } from '../src/screens/Pair';
import { SettingsScreen } from '../src/screens/Settings';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { back, go, useApp } from '../src/store';
import { PALETTES, setThemeChoice, themeChoice } from '../src/theme';

const frame = (bottom: number) => ({ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom } });
const wrap = (el: React.ReactElement, bottom = 34) => <SafeAreaProvider initialMetrics={frame(bottom)}>{el}</SafeAreaProvider>;

let mockGranted = true;
jest.mock('expo-camera', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    CameraView: (p: { testID?: string; enableTorch?: boolean }) => React.createElement(View, { testID: p.testID, accessibilityState: { selected: !!p.enableTorch } }),
    useCameraPermissions: () => [{ granted: mockGranted }, jest.fn(async () => ({ granted: mockGranted }))],
  };
});

const conn = { call: jest.fn(async (m: string) => (m === 'phone.alerts.get' ? { subscribed: true, enabled: true } : {})) } as unknown as Connection;

beforeEach(() => {
  mockGranted = true;
  setThemeChoice('system');
  useApp.setState({ conn: 'online', hosts: [{ origin: 'https://mac.example', deviceId: 'd', token: 'a'.repeat(64), label: 'Studio', pairedAt: 1 }], history: [], route: { name: 'inbox' }, tab: 'projects', v2: true, homeLoaded: true, compat: { source: 'hello', hostVersion: '0.1.70', protocol: { current: 4, min: 1 }, features: new Set(), phoneMin: null, phoneLatest: null, verdict: 'ok' } as never });
});

describe('CLI marks', () => {
  it('uses a different company mark for each CLI, named for VoiceOver', async () => {
    const view = await render(wrap(<>{['claude', 'cursor', 'gemini', 'grok', 'antigravity'].map((kind) => <CliMark key={kind} kind={kind} />)}</>, 0));
    const names = ['Claude', 'Cursor', 'Gemini', 'Grok', 'Antigravity'];
    const marks = names.map((name) => view.getByLabelText(name));
    expect(new Set(marks).size).toBe(5);
    for (const mark of marks) expect(mark.props.accessibilityRole).toBe('image');
  });
});

describe('back stack', () => {
  it('returns to Projects when a project was opened from Projects', () => {
    useApp.setState({ tab: 'projects', route: { name: 'inbox' }, history: [] });
    go({ name: 'project', id: 'p1' });
    go({ name: 'chat', id: 'c1' });
    back();
    expect(useApp.getState().route).toEqual({ name: 'project', id: 'p1' });
    expect(useApp.getState().tab).toBe('projects');
    back();
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    expect(useApp.getState().tab).toBe('projects');
  });
});

describe('large title', () => {
  it('ticket 1375: the Inbox has its title, search, Usage and Settings at the top and the New chat bar at the foot', async () => {
    // One chat, so this is not the first-time welcome (which has no bar).
    useApp.setState({ conn: 'online', homeLoaded: true, attention: [], snoozes: [], projects: [{ id: 'p', name: 'P', path: '/p', lastOpenedAt: 1, archived: false } as never], sessions: { a: { id: 'a', projectId: 'p', kind: 'claude', title: 'A', status: 'idle', archived: false, lastEventAt: 1 } as never } });
    const view = await render(wrap(<InboxV2 />, 0));
    expect(view.getByTestId('inbox-title')).toHaveTextContent('Inbox');
    for (const id of ['inbox-search', 'home-usage', 'home-settings', 'new-chat']) expect(view.getByTestId(id)).toBeTruthy();
    expect(view.queryByTestId('inbox-more')).toBeNull();
  });
});

describe('sheet', () => {
  it('shows a grabber and scrolls its content', async () => {
    const view = await render(wrap(<Sheet visible onClose={() => undefined} testID="demo-sheet"><></></Sheet>, 0));
    expect(view.getByTestId('demo-sheet-grab')).toBeTruthy();
    expect(view.getByTestId('demo-sheet-scroll')).toBeTruthy();
    expect(view.getByTestId('demo-sheet')).toBeTruthy();
  });
});

describe('settings', () => {
  it('shows the Mac, alerts, appearance and remove', async () => {
    const view = await render(wrap(<SettingsScreen conn={conn} origin="https://mac.example" />, 0));
    expect(await view.findByTestId('mac-status')).toHaveTextContent(new RegExp(PHONE_REMOTE.v2.settings.online));
    expect(view.getByTestId('mac-version')).toHaveTextContent(/0\.1\.70/);
    expect(view.getByTestId('alerts-enabled')).toBeTruthy();
    fireEvent.press(view.getByTestId('theme-dark'));
    expect(themeChoice()).toBe('dark');
    setThemeChoice('system');
    expect(view.getByTestId('unpair')).toHaveTextContent(PHONE_NATIVE.settings.removeRow);
  });

  it('a phone removed on the Mac says "Not paired", not "Not reachable right now"', async () => {
    useApp.setState({ conn: 'unpaired' });
    const view = await render(wrap(<SettingsScreen conn={conn} origin="https://mac.example" />, 0));
    expect(await view.findByTestId('mac-status')).toHaveTextContent(new RegExp(PHONE_REMOTE.v2.settings.notPaired));
  });
});

describe('pairing camera', () => {
  it('frames the code and offers a light', async () => {
    const view = await render(wrap(<PairScreen />, 0));
    // One job: the three steps from the shared words, with Scan pinned under them.
    expect(view.getByTestId('pair-steps')).toBeTruthy();
    for (const step of PHONE_REMOTE.native.copy.pairSteps) expect(view.getByText(step)).toBeTruthy();
    fireEvent.press(view.getByTestId('pair-scan'));
    expect(await view.findByTestId('pair-reticle')).toBeTruthy();
    expect(view.getByTestId('pair-looking')).toHaveTextContent(PHONE_REMOTE.native.copy.lookingForCode);
    const torch = view.getByTestId('pair-torch');
    const press = torch.props.onPress ?? torch.props.onClick;
    if (typeof press !== 'function') throw new Error(Object.keys(torch.props).join(','));
    await act(async () => { press(); });
    expect(view.getByTestId('pair-torch')).toHaveTextContent(new RegExp(PHONE_REMOTE.native.copy.torchOn));
  });
  it('Pair stays off until the address and code are a real target', async () => {
    const view = await render(wrap(<PairScreen />, 0));
    await act(async () => { fireEvent.press(view.getByTestId('pair-type')); });
    await act(async () => { fireEvent.changeText(await view.findByTestId('pair-address'), 'studio.tail1.ts.net'); });
    await act(async () => { fireEvent.changeText(view.getByTestId('pair-code'), 'A'); });
    expect(view.getByTestId('pair-submit').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { fireEvent.changeText(view.getByTestId('pair-code'), 'abcd-2346'); });
    expect(view.getByTestId('pair-address').props.value).toBe('studio.tail1.ts.net');
    expect(view.getByTestId('pair-code').props.value).toBe('ABCD2346');
    expect(view.getByTestId('pair-submit').props.accessibilityState).toMatchObject({ disabled: false });
  });
  it('a denied camera offers Settings', async () => {
    mockGranted = false;
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    const view = await render(wrap(<PairScreen />, 0));
    await act(async () => { fireEvent.press(view.getByTestId('pair-scan')); });
    expect(await view.findByTestId('pair-camera-denied')).toBeTruthy();
    fireEvent.press(view.getByTestId('pair-open-settings'));
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });
});
