import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { Keyboard, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Sheet } from '../src/kit/Sheet';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 34 } };

describe('Sheet keyboard avoidance (IDX-1828 N1)', () => {
  afterEach(async () => { await cleanup(); });

  it('lifts by the keyboard height and drops back when it hides', async () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e: unknown) => void) => { handlers[name] = fn; return { remove: () => {} }; }) as never);
    await render(<SafeAreaProvider initialMetrics={frame}><Sheet visible onClose={() => {}} title="S" testID="s"><Text>field</Text></Sheet></SafeAreaProvider>);
    const lift = () => screen.getByTestId('s-lift').props.style;
    const padOf = () => [lift()].flat(3).reduce((a: number, x: { paddingBottom?: number } | undefined) => x?.paddingBottom ?? a, 0);
    expect(padOf()).toBe(0);
    await act(async () => { handlers.keyboardWillShow!({ endCoordinates: { height: 336 } }); });
    expect(padOf()).toBe(336);
    await act(async () => { handlers.keyboardWillHide!({}); });
    expect(padOf()).toBe(0);
  });
});
