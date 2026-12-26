// ticket 1952: the phone's system menus, the one sheet top, and the two ways on for a waiting message.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ThreadItem } from '@idx/phone-core';
import { openAnswer, setAnswerSheet, useAnswer } from '../src/answer';
import { QueuedRows } from '../src/chat/ChatRows';
import { PressMenu, Row, Sheet } from '../src/kit';

const frame = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{node}</SafeAreaProvider>;
afterEach(() => { cleanup(); setAnswerSheet(false); });

describe('phone menus', () => {
  it('a waiting message offers Send now and Stop and send, each with its own delivery', async () => {
    const onNow = jest.fn();
    const item = { kind: 'user', key: 'm1', text: 'also the footer', queued: true } as unknown as Extract<ThreadItem, { kind: 'user' }>;
    await render(wrap(<QueuedRows items={[item]} kind="claude" off={false} onNow={onNow} onEdit={() => undefined} onRemove={() => undefined} />));
    await fireEvent.press(screen.getByTestId('queue-now-m1'));
    await fireEvent(screen.getByTestId('queued-menu-m1'), 'accessibilityAction', { nativeEvent: { actionName: 'stop' } });
    expect(onNow.mock.calls.map((c) => c[1])).toEqual(['now', 'redirect']);
  });

  it('a system menu runs the picked command and never a dimmed one', async () => {
    const run = jest.fn();
    const off = jest.fn();
    await render(wrap(<PressMenu testID="m" items={[{ id: 'a', title: 'A', onPress: run }, { id: 'b', title: 'B', disabled: true, onPress: off }]}><Text>x</Text></PressMenu>));
    await act(async () => { fireEvent(screen.getByTestId('m'), 'pressAction', { nativeEvent: { event: 'a' } }); });
    await act(async () => { fireEvent(screen.getByTestId('m'), 'pressAction', { nativeEvent: { event: 'b' } }); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(off).not.toHaveBeenCalled();
  });

  it('a long-press menu lies inside its row, so a tap still reaches the row', async () => {
    const open = jest.fn();
    await render(wrap(<Row testID="r" kind="claude" title="A chat" onPress={open} menu={[{ id: 'a', title: 'A', onPress: () => undefined }]} />));
    expect(within(screen.getByTestId('r')).getByTestId('r-menu')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('r-menu'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('every sheet has a title with Close, and Back instead on an inner page', async () => {
    const view = await render(wrap(<Sheet visible onClose={() => undefined} title="One" testID="s"><Text>x</Text></Sheet>));
    expect(screen.getByTestId('s-title')).toHaveTextContent('One');
    expect(screen.getByTestId('s-close')).toBeTruthy();
    await view.rerender(wrap(<Sheet visible onClose={() => undefined} onBack={() => undefined} title="Two" testID="s"><Text>x</Text></Sheet>));
    expect(screen.getByTestId('s-back')).toBeTruthy();
    expect(screen.queryByTestId('s-close')).toBeNull();
  });

  it('only "Say what to do instead" asks the Answer sheet to focus its line', () => {
    setAnswerSheet(true);
    openAnswer('c', true);
    expect(useAnswer.getState()).toEqual({ chatId: 'c', say: true });
    openAnswer('c');
    expect(useAnswer.getState().say).toBe(false);
  });
});
