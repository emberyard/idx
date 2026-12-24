import { afterEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'Light' },
  NotificationFeedbackType: { Success: 'Success', Warning: 'Warning' },
}));
import { Alert } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { APPROVAL_TEST_IDS, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission } from '@idx/protocol/schemas';
import * as Haptics from 'expo-haptics';
import { Approval } from '../src/chat/Approval';
import { pendingAllows, resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const perm = (over: Partial<Permission> = {}): Permission =>
  ({ id: 'p1', tool: 'Bash', input: { command: 'pnpm -r test' }, title: 'Run the test suite?', risk: { level: 'safe', reason: 'Reads files.' }, ...over } as unknown as Permission);

/** A Mac that says `waiting` is still waiting (IDX-1920: asked before an answer goes), and the answers it was sent. */
const mac = (waiting: Permission) => {
  const answers: Array<[string, unknown]> = [];
  const conn = { call: jest.fn(async (m: string, p: unknown) => { if (m === 'session.answerPermission') answers.push([m, p]); return m === 'session.messages' ? { messages: [], pendingPermissions: [waiting] } : {}; }) } as unknown as Connection;
  return { conn, answers };
};

describe('native approvals (IDX-1185)', () => {
  afterEach(async () => {
    resetPendingAllows();
    await cleanup();
    jest.useRealTimers();
    useApp.setState({ conn: 'online' });
  });

  it('a low Allow still sends after the card unmounts, and Undo after leaving sends nothing', async () => {
    jest.useFakeTimers();
    const calls: Array<[string, unknown]> = [];
    const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return m === 'session.messages' ? { messages: [], pendingPermissions: [perm()] } : {}; }) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    const view = await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm()} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('allow'));
    await view.unmount();
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(calls.filter(([m]) => m === 'session.answerPermission')).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow' }]]);
  });

  it('Undo after the card is gone sends nothing', async () => {
    jest.useFakeTimers();
    const calls: Array<[string, unknown]> = [];
    const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return {}; }) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    const view = await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm({ id: 'p2' })} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('allow'));
    await view.unmount();
    pendingAllows.undo('p2');
    await act(async () => { jest.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(calls).toEqual([]);
  });

  it('the risk word is on the card for low, medium and high, and Allow stays the filled control', async () => {
    const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    for (const [level, word] of [['safe', PHONE_WORDS.risk.safe], ['caution', PHONE_WORDS.risk.caution], ['serious', PHONE_WORDS.risk.serious]] as const) {
      await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm({ risk: { level, reason: 'Because.' } })} sessionId="s" conn={conn} /></SafeAreaProvider>);
      expect(screen.getByText(word)).toBeTruthy();
      expect(screen.queryByText('Needs you')).toBeNull();
      const right = screen.getByTestId('allow');
      expect(right).toHaveTextContent(level === 'serious' ? PHONE_WORDS.buttons.review : PHONE_WORDS.buttons.allow);
      await cleanup();
    }
  });

  it('plan puts Keep planning on the left and Approve plan on the right', async () => {
    const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm({ tool: 'ExitPlanMode', input: { plan: 'Do the thing.' }, risk: undefined })} sessionId="s" conn={conn} /></SafeAreaProvider>);
    const keep = screen.getByTestId('keep-planning');
    const approve = screen.getByTestId('approve-plan');
    expect(keep.parent!.children.indexOf(keep)).toBeLessThan(approve.parent!.children.indexOf(approve));
  });

  it('a question can pick several options and Other answer, and sends that list', async () => {
    useApp.setState({ conn: 'online' });
    const p = perm({
      tool: 'AskUserQuestion', isQuestion: true, input: {
        questions: [{ question: 'Which sizes?', multiSelect: true, options: [{ label: 'Small' }, { label: 'Large' }] }],
      },
    });
    const { conn, answers } = mac(p);
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={p} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('answer-0'));
    await fireEvent.press(screen.getByTestId('answer-1'));
    await act(async () => { screen.getByTestId(APPROVAL_TEST_IDS.questionOther).props.onChangeText('Custom'); });
    await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.questionSend));
    expect(answers[0]).toEqual(['session.answerPermission', {
      id: 's', permissionId: 'p1', decision: 'allow', answers: { 'Which sizes?': ['Small', 'Large', 'Custom'] },
    }]);
  });

  it('high risk: Allow in the Review sheet is one tap, no alert, for touch and VoiceOver alike (IDX-1343)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const risky = perm({ risk: { level: 'serious', reason: 'Deletes.' } });
    const { conn, answers } = mac(risky);
    useApp.setState({ conn: 'online' });
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={risky} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('allow'));
    expect(answers).toEqual([]);
    await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.hold)); });
    expect(alert).not.toHaveBeenCalled();
    expect(answers.map((c) => (c[1] as { decision: string }).decision)).toEqual(['allow']);
    alert.mockRestore();
  });

  it('calls a light haptic on Deny', async () => {
    const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm()} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('deny'));
    expect(Haptics.impactAsync).toHaveBeenCalled();
  });

  it('a success haptic when the Review sheet\'s Allow is sent (no hold haptics any more)', async () => {
    const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
    useApp.setState({ conn: 'online' });
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm({ risk: { level: 'serious', reason: 'Deletes.' } })} sessionId="s" conn={conn} /></SafeAreaProvider>);
    await fireEvent.press(screen.getByTestId('allow'));
    await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.hold)); });
    expect(Haptics.notificationAsync).toHaveBeenCalled();
  });
});
