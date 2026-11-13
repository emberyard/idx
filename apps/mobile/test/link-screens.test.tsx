import type * as React from 'react';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StepUpConfirm } from '../src/link/screens';
import type { ShownChallenge } from '../src/link/stepup';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>);

const ACTION = 'git reset --hard origin/main\nrm -rf apps/mobile/ios/build';

function shown(over: Partial<ShownChallenge> = {}): ShownChallenge {
  return {
    messageB64: 'Zml4dHVyZQ',
    actionText: ACTION,
    decision: 'allow',
    macId: 'mac',
    deviceId: 'phone',
    permissionId: 'ps',
    expiresAt: 1_700_000_090,
    title: 'Reset the branch',
    project: 'IDX',
    cli: 'claude',
    ...over,
  };
}

afterEach(() => { cleanup(); });

describe('step-up screen', () => {
  it('shows the challenge text byte for byte', async () => {
    const send = jest.fn();
    await wrap(<StepUpConfirm live={false} shown={shown()} nowSec={1_700_000_000} send={send} onDone={() => undefined} />);
    expect(screen.getByTestId('step-up-command-text').props.children).toBe(ACTION);
    expect(screen.getByText('You are confirming Allow once.')).toBeTruthy();
    expect(screen.getByTestId('step-up-expiry')).toHaveTextContent('Expires in 1:30');
    expect(send).not.toHaveBeenCalled();
  });

  it('disables confirm after expiry and sends nothing', async () => {
    const send = jest.fn();
    await wrap(<StepUpConfirm live={false} shown={shown({ expiresAt: 1_700_000_000 })} nowSec={1_700_000_000} send={send} onDone={() => undefined} />);
    expect(screen.getByTestId('step-up-expired')).toHaveTextContent('This request expired on the Mac.');
    expect(screen.getByTestId('step-up-confirm')).toBeDisabled();
    fireEvent.press(screen.getByTestId('step-up-confirm'));
    expect(send).not.toHaveBeenCalled();
  });
});
