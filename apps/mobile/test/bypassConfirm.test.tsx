import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { BypassConfirmBody } from '../src/chat/BypassConfirm';
import { BYPASS_CONFIRM, deviceAuth } from '../src/chat/deviceAuth';

const real = deviceAuth.current;
afterEach(async () => { deviceAuth.current = real; await cleanup(); });
const setAuth = (level: 'device' | 'none', ok: boolean) => { deviceAuth.current = { level: async () => level, confirm: jest.fn(async () => ok) as never }; };

describe('Run without asking: the confirmation on this phone', () => {
  it('Face ID, Touch ID or the passcode confirms; only then the caller hears', async () => {
    setAuth('device', true);
    const done = jest.fn();
    await render(<BypassConfirmBody onCancel={() => undefined} onConfirmed={done} />);
    await act(async () => { await Promise.resolve(); });
    expect(done).not.toHaveBeenCalled();
    await act(async () => { await fireEvent.press(screen.getByTestId('bypass-ok')); });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('a failed or cancelled confirmation turns nothing on and says so', async () => {
    setAuth('device', false);
    const done = jest.fn();
    await render(<BypassConfirmBody onCancel={() => undefined} onConfirmed={done} />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await fireEvent.press(screen.getByTestId('bypass-ok')); });
    expect(done).not.toHaveBeenCalled();
    expect(screen.getByTestId('bypass-failed')).toHaveTextContent(BYPASS_CONFIRM.notConfirmed);
  });
  it('a phone with no passcode or biometrics needs the word RUN typed', async () => {
    setAuth('none', false);
    const done = jest.fn();
    await render(<BypassConfirmBody onCancel={() => undefined} onConfirmed={done} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('bypass-ok').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { fireEvent.changeText(screen.getByTestId('bypass-typed'), 'run now'); });
    expect(screen.getByTestId('bypass-ok').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { fireEvent.changeText(screen.getByTestId('bypass-typed'), 'RUN'); });
    await act(async () => { await fireEvent.press(screen.getByTestId('bypass-ok')); });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('Cancel confirms nothing', async () => {
    setAuth('device', true);
    const cancel = jest.fn();
    const done = jest.fn();
    await render(<BypassConfirmBody onCancel={cancel} onConfirmed={done} />);
    await fireEvent.press(screen.getByTestId('bypass-cancel'));
    expect(cancel).toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });
});
