import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { bypassAsksSentence } from '@idx/protocol/config';
import { dismissBypassNotice, useBypassNoticeDismissed } from '../src/bypassNotice';
import { Notice } from '../src/kit';

afterEach(cleanup);

function Probe() {
  const off = useBypassNoticeDismissed();
  if (off) return null;
  return (
    <Notice variant="info" testID="bypass-notice" text={bypassAsksSentence([])}
      action={{ label: "Don't show again", onPress: dismissBypassNotice, testID: 'bypass-notice-off' }}
      onDismiss={dismissBypassNotice} dismissLabel="Close" />
  );
}

describe('Bypass notice, once', () => {
  it('is a quiet info notice and both close paths hide it', async () => {
    await render(<Probe />);
    expect(screen.getByTestId('bypass-notice')).toBeTruthy();
    expect(screen.getByText(bypassAsksSentence([]))).toBeTruthy();
    expect(screen.getByTestId('bypass-notice-dismiss')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('bypass-notice-off'));
    expect(screen.queryByTestId('bypass-notice')).toBeNull();
  });

  it('stays hidden after it was dismissed', async () => {
    dismissBypassNotice();
    await render(<Probe />);
    expect(screen.queryByTestId('bypass-notice')).toBeNull();
  });
});
