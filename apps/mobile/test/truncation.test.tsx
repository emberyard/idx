import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { T } from '../src/kit/base';
import { cutText } from '../src/truncation';

const lines = (...text: string[]) => text.map((t) => ({ text: t, height: 20 }));

describe('cutText measures layout', () => {
  it('is not fooled by a full accessibility string: lines that hold less than the source are cut', () => {
    expect(cutText({ source: 'Send failure to agent', numberOfLines: 1, lines: lines('Send failu') })).toBe(true);
  });
  it('more lines than numberOfLines allows is cut', () => {
    expect(cutText({ source: 'Re-run failed checks', numberOfLines: 1, lines: lines('Re-run failed', 'checks') })).toBe(true);
  });
  it('lines taller than the box are cut', () => {
    expect(cutText({ source: 'Re-run failed checks', lines: lines('Re-run failed', 'checks'), boxHeight: 22 })).toBe(true);
  });
  it('a whole label is not cut, even one that contains an ellipsis on purpose', () => {
    expect(cutText({ source: 'Starting…', numberOfLines: 1, lines: lines('Starting…'), boxHeight: 20 })).toBe(false);
    expect(cutText({ source: 'Re-run failed checks', lines: lines('Re-run failed', 'checks'), boxHeight: 40 })).toBe(false);
  });
});

describe('the shots build reports a cut Text', () => {
  afterEach(() => { delete process.env.EXPO_PUBLIC_PHONE_SHOTS; });
  it('posts the cut string to the scene server when a Text drew one line of two', async () => {
    process.env.EXPO_PUBLIC_PHONE_SHOTS = '1';
    const fetchMock = jest.fn(async () => ({}));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    await render(<T numberOfLines={1} testID="cut">Send failure to agent</T>);
    const node = screen.getByTestId('cut');
    fireEvent(node, 'textLayout', { nativeEvent: { lines: [{ text: 'Send failu', height: 20 }] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/truncated?text=Send%20failure%20to%20agent');
  });
  it('stays silent when the whole string was drawn', async () => {
    process.env.EXPO_PUBLIC_PHONE_SHOTS = '1';
    const fetchMock = jest.fn(async () => ({}));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    await render(<T testID="ok">Review</T>);
    fireEvent(screen.getByTestId('ok'), 'textLayout', { nativeEvent: { lines: [{ text: 'Review', height: 20 }] } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
