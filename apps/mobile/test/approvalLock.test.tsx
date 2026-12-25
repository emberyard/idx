import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission } from '@idx/protocol/schemas';
import { APPROVAL_TEST_IDS } from '@idx/phone-core';
import { Approval } from '../src/chat/Approval';
import { resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';
import { PALETTES } from '../src/theme';

// IDX-1164 (wave 3, lane K5): the native approval lock. Written BEFORE the kit move and must pass unchanged after it. Presentation moves; the slots,
// the hold time, the VoiceOver fallback, the undo window, the confirm sheets and the answers sent do not.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
/** IDX-1343: a command the card folds (more than six lines). Only then does medium still open the confirm sheet. */
const CUT = Array.from({ length: 12 }, (_, i) => `pnpm --filter pkg-${i} run build`).join('\n');
const perm = (level: 'safe' | 'caution' | 'serious', command = 'pnpm -r test'): Permission =>
  ({ id: 'p1', tool: 'Bash', input: { command }, title: 'Run the test suite?', risk: { level, reason: 'Reads files and runs tests.' } } as unknown as Permission);
/** The request on the card: the Mac is asked what still waits before an answer goes (IDX-1920). */
let shown: Permission | null = null;
const setup = () => {
  const calls: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return m === 'session.messages' ? { messages: [], pendingPermissions: [shown] } : {}; }) } as unknown as Connection;
  useApp.setState({ conn: 'online' });
  return { conn, calls };
};
const view = async (level: 'safe' | 'caution' | 'serious', conn: Connection, command?: string) =>
  await render(<SafeAreaProvider initialMetrics={frame}><Approval p={(shown = perm(level, command))} sessionId="s" conn={conn} /></SafeAreaProvider>);
const answers = (calls: Array<[string, unknown]>) => calls.filter(([k]) => k === 'session.answerPermission');
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe('approval lock (native)', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { resetPendingAllows(); await cleanup(); jest.useRealTimers(); useApp.setState({ conn: 'online' }); });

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
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  it('medium, command cut off on the card: Allow opens the confirm sheet; Allow is the filled button and Not now is not (IDX-1343)', async () => {
    const { conn, calls } = setup();
    await view('caution', conn, CUT);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(answers(calls)).toHaveLength(0);
    const cancel = screen.getByTestId('allow-confirm-deny');
    const send = screen.getByTestId(APPROVAL_TEST_IDS.hold);
    expect(cancel.parent!.children.indexOf(cancel)).toBeLessThan(cancel.parent!.children.indexOf(send));
    expect([PALETTES.light.accent, PALETTES.dark.accent]).toContain(flat(APPROVAL_TEST_IDS.hold).backgroundColor);
    expect([PALETTES.light.accent, PALETTES.dark.accent]).not.toContain(flat('allow-confirm-deny').backgroundColor);
    await fireEvent.press(send);
    expect(answers(calls)).toHaveLength(1);
  });

  it('serious: Review opens the sheet; Allow there is one tap, the same for VoiceOver (IDX-1343: no hold)', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(answers(calls)).toHaveLength(0);
    const allow = screen.getByTestId(APPROVAL_TEST_IDS.hold);
    expect(allow).toHaveTextContent(PHONE_CHAT_V2.copy.allow, { exact: false });
    await act(async () => { await fireEvent.press(allow); });
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  it('serious: the hold button is the ink primary, not the danger fill', async () => {
    const { conn } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    const hold = flat(APPROVAL_TEST_IDS.hold);
    expect([PALETTES.light.accent, PALETTES.dark.accent]).toContain(hold.backgroundColor);
    expect([PALETTES.light['danger-solid'], PALETTES.dark['danger-solid']]).not.toContain(hold.backgroundColor);
  });

  it('serious: the sheet has Hold to allow and Deny, and no Not now; Deny answers deny; the scrim sends nothing', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(screen.queryByText(PHONE_V2.copy.confirmCancel)).toBeNull();
    expect(screen.queryByTestId('allow-serious-cancel')).toBeNull();
    expect(answers(calls)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('allow-serious-deny'));
    expect(answers(calls)).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'deny' }]]);
  });

  it('the scrim really closes a sheet and sends nothing', async () => {
    const { conn, calls } = setup();
    await view('serious', conn);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-serious')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('allow-serious-scrim', { includeHiddenElements: true }));
    await waitFor(() => expect(screen.queryByTestId('allow-serious')).toBeNull()); // the sheet slides away
    expect(answers(calls)).toHaveLength(0);
  });

  it('both sheets have the same order (Deny, then the decision) and a quiet Decide later that sends nothing', async () => {
    for (const [level, sheetId, laterId, decisionId] of [['caution', 'allow-confirm', 'allow-confirm-later', APPROVAL_TEST_IDS.hold], ['serious', 'allow-serious', 'allow-serious-later', APPROVAL_TEST_IDS.hold]] as const) {
      const { conn, calls } = setup();
      await view(level, conn, level === 'caution' ? CUT : undefined);
      await fireEvent.press(screen.getByTestId('allow'));
      const deny = screen.getByTestId(level === 'serious' ? 'allow-serious-deny' : 'allow-confirm-deny');
      const decision = screen.getByTestId(decisionId);
      const kids = deny.parent!.children;
      expect(kids.indexOf(deny)).toBeLessThan(kids.indexOf(decision));
      expect(screen.getByTestId(laterId)).toHaveTextContent(APPROVAL_FLOW.copy.decideLater);
      await fireEvent.press(screen.getByTestId(laterId));
      expect(screen.queryByTestId(sheetId)).toBeNull();
      expect(answers(calls)).toHaveLength(0);
      await cleanup();
    }
  });

  it('VoiceOver escape (two-finger Z) closes the sheet and sends nothing', async () => {
    const { conn, calls } = setup();
    await view('caution', conn, CUT);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(typeof screen.getByTestId('allow-confirm').props.onAccessibilityEscape).toBe('function');
    await act(async () => { fireEvent(screen.getByTestId('allow-confirm'), 'accessibilityEscape'); });
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(answers(calls)).toHaveLength(0);
  });
});
