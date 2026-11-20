import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_COMPAT, featureSince, legacyFeatures } from '@idx/protocol/config-compat';
import { InboxV2 as InboxScreen } from '../src/screens/InboxV2';
import { UpdateNeededScreen, updateCopy } from '../src/screens/UpdateNeeded';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (ui: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{ui}</SafeAreaProvider>;

describe('IDX-746 update screens', () => {
  it('uses the plan\'s exact words', () => {
    expect(updateCopy('macPairing', null, '0.1.58')).toEqual({
      title: 'Update IDX on your Mac',
      body: 'This app needs IDX 0.1.58 or later on your Mac. Your Mac has an older IDX. On the Mac, choose IDX ▸ Check for Updates, then scan the code again.',
    });
    expect(updateCopy('macOld', '0.1.40', '0.1.58')).toEqual({ title: 'Update IDX on your Mac', body: 'This iPhone needs IDX 0.1.58 or later on the Mac' });
    expect(updateCopy('appOld', '0.1.71', '0.1.58')).toEqual({ title: 'Update this app', body: 'Your Mac runs IDX 0.1.71, which needs a newer IDX. Update it in TestFlight.' });
    expect(featureSince('pair.native')).toBe('0.1.58');
  });

  it('a Mac that is too old: Try again and Use in Safari (the Mac\'s own web app)', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    const again = jest.fn();
    await render(wrap(<UpdateNeededScreen kind="macOld" hostVersion="0.1.40" minVersion="0.1.58" origin="https://mac.ts.net" onTryAgain={again} />));
    expect(screen.getByTestId('update-title')).toHaveTextContent('Update IDX on your Mac');
    expect(screen.getByTestId('update-body')).toHaveTextContent('This iPhone needs IDX 0.1.58 or later on the Mac');
    expect(screen.getByTestId('update-mac')).toHaveTextContent('On the Mac: 0.1.40');
    expect(screen.getByTestId('update-needs')).toHaveTextContent('Needs 0.1.58 or later');
    expect(screen.queryByTestId('update-testflight')).toBeNull();
    await fireEvent.press(screen.getByTestId('update-retry'));
    expect(again).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('update-safari'));
    expect(open).toHaveBeenCalledWith('https://mac.ts.net/');
    open.mockRestore();
  });

  it('an app that is too old: Open TestFlight instead of Try again', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await render(wrap(<UpdateNeededScreen kind="appOld" hostVersion="0.1.71" minVersion="0.1.58" origin="https://mac.ts.net" onTryAgain={() => undefined} />));
    expect(screen.queryByTestId('update-needs')).toBeNull();
    expect(screen.queryByTestId('update-mac')).toBeNull();
    expect(screen.getByTestId('update-app-version')).toBeTruthy();
    expect(screen.queryByTestId('update-retry')).toBeNull();
    await fireEvent.press(screen.getByTestId('update-testflight'));
    expect(open).toHaveBeenCalledWith(PHONE_COMPAT.testflightUrl);
    open.mockRestore();
  });
});

describe('IDX-746 inline: a feature the Mac lacks', () => {
  const base = { conn: 'online' as const, hosts: [], sessions: { a: { id: 'a', projectId: 'p', kind: 'claude', title: 'Chat a', status: 'idle', archived: false, lastEventAt: Date.now() } as never }, attention: [], snoozes: [], projects: [], homeLoaded: true };
  it('Results is greyed, with no tap, and says which IDX has it', async () => {
    useApp.setState({ ...base, compat: { source: 'version', hostVersion: '0.1.57', protocol: { current: 1, min: 1 }, features: new Set(legacyFeatures('0.1.57')), phoneMin: null, phoneLatest: null, verdict: 'ok' } });
    await render(wrap(<InboxScreen />));
    expect(screen.getByTestId('results-needs')).toHaveTextContent('Needs IDX 0.1.58 on your Mac.');
    expect(screen.getByTestId('open-results').props.accessibilityState).toMatchObject({ disabled: true });
  });
  it('a Mac with results (or one not asked yet) shows the plain button', async () => {
    useApp.setState({ ...base, compat: null });
    await render(wrap(<InboxScreen />));
    expect(screen.queryByTestId('results-needs')).toBeNull();
    expect(screen.getByTestId('open-results').props.accessibilityState).toMatchObject({ disabled: false });
  });
});
