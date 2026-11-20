import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { APP_VERSION } from '../src/appInfo';
import { UpdateNeededScreen } from '../src/screens/UpdateNeeded';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (ui: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{ui}</SafeAreaProvider>;

describe('the update screen names the older side', () => {
  afterEach(async () => { await cleanup(); });
  it('a Mac older than this app is told to update the Mac, even if the screen was asked for the app', async () => {
    await render(wrap(<UpdateNeededScreen kind="appOld" hostVersion="0.1.40" minVersion="0.1.58" origin="https://mac.ts.net" onTryAgain={() => undefined} />));
    expect(screen.getByTestId('update-title')).toHaveTextContent('Update IDX on your Mac');
    expect(screen.getByTestId('update-mac')).toHaveTextContent('On the Mac: 0.1.40');
    expect(screen.getByTestId('update-phone')).toHaveTextContent(`On this iPhone: ${APP_VERSION}`);
    expect(screen.getByTestId('update-which')).toBeTruthy();
    expect(screen.queryByTestId('update-testflight')).toBeNull();
  });
  it('an app older than the Mac is told to update in TestFlight', async () => {
    await render(wrap(<UpdateNeededScreen kind="appOld" hostVersion="9.0.0" minVersion="0.1.58" origin="https://mac.ts.net" onTryAgain={() => undefined} />));
    expect(screen.getByTestId('update-title')).toHaveTextContent('Update this app');
    expect(screen.getByTestId('update-testflight')).toBeTruthy();
  });
});
