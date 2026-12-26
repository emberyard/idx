import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission } from '@idx/protocol/schemas';
import { APPROVAL_TEST_IDS } from '@idx/phone-core';
import { closeAnswer, openAnswer } from '../src/answer';
import { AnswerSheet } from '../src/chat/AnswerSheet';
import { Approval } from '../src/chat/Approval';
import { HOLD, holdFor, readWhole } from './requestCard';
import { resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';
import { PALETTES } from '../src/theme';

// IDX-1164 (wave 3, lane K5): the native approval lock. Written BEFORE the kit move and must pass unchanged after it. Presentation moves; the slots,
// the hold time, the VoiceOver fallback, the undo window, the confirm sheets and the answers sent do not.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
/** A command of many lines, read whole in the sheet. */
const CUT = Array.from({ length: 12 }, (_, i) => `pnpm --filter pkg-${i} run build`).join('\n');
/** Each request has its own id: one that was answered is not shown again. */
let n = 0;
const perm = (level: 'safe' | 'caution' | 'serious', command = 'pnpm -r test'): Permission =>
  ({ id: `p${n += 1}`, tool: 'Bash', input: { command }, title: 'Run the test suite?', risk: { level, reason: 'Reads files and runs tests.' } } as unknown as Permission);
/** The request on the card: the Mac is asked what still waits before an answer goes (IDX-1920). */
let shown: Permission | null = null;
const setup = () => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return m === 'session.messages' ? { messages: [], pendingPermissions: [shown] } : {}; }) } as unknown as Connection;
  useApp.setState({ conn: 'online' });
  return { conn, calls };
};
const view = async (level: 'safe' | 'caution' | 'serious', conn: Connection, command?: string) =>
  await render(<SafeAreaProvider initialMetrics={frame}><Approval p={(shown = perm(level, command))} sessionId="s" conn={conn} /><AnswerSheet conn={conn} /></SafeAreaProvider>);
/** The whole request, as Review opens it. */
const review = async () => { await act(async () => { openAnswer('s'); }); await screen.findByTestId('answer-deny'); };
const answers = (calls: Array<[string, unknown]>) => calls.filter(([k]) => k === 'session.answerPermission');
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe('approval lock (native)', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { closeAnswer(); resetPendingAllows(); await cleanup(); jest.useRealTimers(); useApp.setState({ conn: 'online' }); });

  it('slots: Deny first, then Allow (low and medium) or Review (serious); Later does not exist on the card', async () => {
    for (const [level, word] of [['safe', PHONE_CHAT_V2.copy.allow], ['caution', PHONE_CHAT_V2.copy.allow], ['serious', PHONE_NATIVE.needs.review]] as const) {
      const { conn } = setup();
      await view(level, conn);
      const deny = screen.getByTestId('deny');
      const allow = screen.getByTestId('allow');
      expect(allow).toHaveTextContent(word, { exact: false });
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
    await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.undoButton));
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs * 2); });
    expect(answers(calls)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('allow'));
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: shown!.id, decision: 'allow' }]]);
  });

  it('medium, read whole in the sheet: Allow waits until all of it was on the screen, and is the filled button beside Deny', async () => {
    const { conn, calls } = setup();
    await view('caution', conn, CUT);
    await review();
    expect(screen.getByTestId('answer-allow').props.accessibilityState).toMatchObject({ disabled: true });
    await readWhole();
    const deny = screen.getByTestId('answer-deny');
    const send = screen.getByTestId('answer-allow');
    expect(deny.parent!.children.indexOf(deny)).toBeLessThan(deny.parent!.children.indexOf(send));
    expect([PALETTES.light.accent, PALETTES.dark.accent]).toContain(flat('answer-allow').backgroundColor);
    expect([PALETTES.light.accent, PALETTES.dark.accent]).not.toContain(flat('answer-deny').backgroundColor);
    await act(async () => { await fireEvent.press(send); });
    expect(answers(calls)).toHaveLength(1);
  });

  it('serious: Review opens the sheet and sends nothing; a tap, or letting go early, sends nothing; holding for the whole time allows once (ticket 2039)', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await act(async () => { await fireEvent.press(screen.getByTestId('allow')); });
    await screen.findByTestId('answer-deny');
    expect(answers(calls)).toHaveLength(0);
    await holdFor(HOLD); // not read to its end yet
    expect(answers(calls)).toHaveLength(0);
    await readWhole();
    expect(screen.getByTestId('answer-allow')).toHaveTextContent(PHONE_NATIVE.approval.hold);
    await act(async () => { await fireEvent.press(screen.getByTestId('answer-allow')); });
    await holdFor(PHONE_NATIVE.holdMs / 2);
    expect(answers(calls)).toHaveLength(0);
    await holdFor(HOLD);
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: shown!.id, decision: 'allow' }]]);
  });

  it('serious: the hold button is never the danger fill, and Deny in the sheet answers deny', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await review();
    await readWhole();
    expect([PALETTES.light['danger-solid'], PALETTES.dark['danger-solid']]).not.toContain(flat('answer-allow').backgroundColor);
    expect(screen.queryByText(PHONE_V2.copy.confirmCancel)).toBeNull();
    await act(async () => { await fireEvent.press(screen.getByTestId('answer-deny')); });
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: shown!.id, decision: 'deny' }]]);
  });

  it('the scrim and the VoiceOver escape close the sheet and send nothing', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await review();
    await fireEvent.press(screen.getByTestId('answer-sheet-scrim', { includeHiddenElements: true }));
    await waitFor(() => expect(screen.queryByTestId('answer-sheet')).toBeNull()); // the sheet slides away
    await review();
    expect(typeof screen.getByTestId('answer-sheet').props.onAccessibilityEscape).toBe('function');
    await act(async () => { fireEvent(screen.getByTestId('answer-sheet'), 'accessibilityEscape'); });
    expect(screen.queryByTestId('answer-sheet')).toBeNull();
    expect(answers(calls)).toHaveLength(0);
  });
});
