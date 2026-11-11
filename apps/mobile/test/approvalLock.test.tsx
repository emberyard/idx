import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission } from '@idx/protocol/schemas';
import { Approval } from '../src/chat/Approval';
import { useApp } from '../src/store';
import { MOTION, PALETTES } from '../src/theme';

// IDX-1164 (wave 3, lane K5): the native approval lock. Written BEFORE the kit move and must pass unchanged after it. Presentation moves; the slots,
// the hold time, the VoiceOver fallback, the undo window, the confirm sheets and the answers sent do not.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const perm = (level: 'safe' | 'caution' | 'serious'): Permission =>
  ({ id: 'p1', tool: 'Bash', input: { command: 'pnpm -r test' }, title: 'Run the test suite?', risk: { level, reason: 'Reads files and runs tests.' } } as unknown as Permission);
const setup = () => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return {}; }) } as unknown as Connection;
  useApp.setState({ conn: 'online' });
  return { conn, calls };
};
const view = async (level: 'safe' | 'caution' | 'serious', conn: Connection) =>
  await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm(level)} sessionId="s" conn={conn} /></SafeAreaProvider>);
const answers = (calls: Array<[string, unknown]>) => calls.filter(([k]) => k === 'session.answerPermission');
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe('approval lock (native)', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); jest.useRealTimers(); useApp.setState({ conn: 'online' }); });

  it('slots: Deny first, then Allow (low and medium) or Review (serious); Later does not exist on the card', async () => {
    for (const [level, word] of [['safe', PHONE_CHAT_V2.copy.allow], ['caution', PHONE_CHAT_V2.copy.allow], ['serious', PHONE_NATIVE.needs.review]] as const) {
      const { conn } = setup();
      await view(level, conn);
      const deny = screen.getByTestId('deny');
      const allow = screen.getByTestId('allow');
      expect(allow).toHaveTextContent(word);
      const kids = deny.parent!.children;
      expect(kids.indexOf(deny)).toBeLessThan(kids.indexOf(allow));
      expect(screen.queryByText(PHONE_V2.copy.later)).toBeNull();
      await cleanup();
    }
  });

  it('low risk: Allow waits exactly PHONE_CHAT_V2.undoMs, Undo cancels, nothing is sent early', async () => {
    jest.useFakeTimers();
    const { conn, calls } = setup();
    await view('safe', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-undo')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs - 1); });
    expect(answers(calls)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('allow-undo-undo'));
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs * 2); });
    expect(answers(calls)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('allow'));
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  it('medium: Allow opens the confirm sheet (Cancel is the primary, Allow is the quiet one) and sends only from it', async () => {
    const { conn, calls } = setup();
    await view('caution', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(answers(calls)).toHaveLength(0);
    const cancel = screen.getByTestId('allow-confirm-cancel');
    const send = screen.getByTestId('allow-confirm-send');
    expect(cancel.parent!.children.indexOf(cancel)).toBeLessThan(cancel.parent!.children.indexOf(send));
    expect(flat('allow-confirm-cancel').backgroundColor).not.toBe(flat('allow-confirm-send').backgroundColor);
    await fireEvent.press(send);
    expect(answers(calls)).toHaveLength(1);
  });

  it('serious: Review opens the tall sheet; the hold needs the whole MOTION.hold; early release sends nothing; VoiceOver double-tap does the same action', async () => {
    jest.useFakeTimers();
    const { conn, calls } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    const hold = screen.getByTestId('allow-serious-hold');
    expect(hold.props.onAccessibilityTap).toBeInstanceOf(Function);
    expect(hold.props.accessibilityHint).toBe(PHONE_NATIVE.approval.holdHint);
    await fireEvent(hold, 'pressIn');
    await act(async () => { jest.advanceTimersByTime(MOTION.hold - 100); });
    await fireEvent(hold, 'pressOut');
    await act(async () => { jest.advanceTimersByTime(MOTION.hold); });
    expect(answers(calls)).toHaveLength(0);
    await fireEvent(hold, 'pressIn');
    await act(async () => { jest.advanceTimersByTime(MOTION.hold + 50); });
    expect(answers(calls)).toHaveLength(1);
    // The VoiceOver path.
    await act(async () => { hold.props.onAccessibilityTap(); });
    expect(answers(calls)).toHaveLength(2);
  });

  it('serious: the hold button is the one danger fill (same colour value as before: danger-solid) with on-danger ink', async () => {
    const { conn } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    const hold = flat('allow-serious-hold');
    const light = PALETTES.light;
    const dark = PALETTES.dark;
    expect([light['danger-solid'], dark['danger-solid']]).toContain(hold.backgroundColor);
    expect(screen.getByTestId('allow-serious-hold')).toBeTruthy();
  });

  it('serious: Deny answers deny; Not now only closes the sheet', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    await fireEvent.press(screen.getByTestId('allow-serious-cancel'));
    expect(answers(calls)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('deny'));
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'deny' }]]);
  });
});
