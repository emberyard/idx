import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Platform, Vibration } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PERMISSION_ANSWER, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import type { Permission } from '@idx/protocol/schemas';

const mockHaptics = {
  impact: jest.fn(async (_style?: unknown) => undefined),
  note: jest.fn(async (_kind?: unknown) => undefined),
  select: jest.fn(async () => undefined),
};
jest.mock('expo-haptics', () => ({
  impactAsync: (style: unknown) => mockHaptics.impact(style),
  notificationAsync: (kind: unknown) => mockHaptics.note(kind),
  selectionAsync: () => mockHaptics.select(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

const mockPair = { fn: jest.fn(async (..._args: unknown[]): Promise<unknown> => ({ ok: false, error: 'failed' })) };
jest.mock('../src/net', () => ({
  pair: (...args: unknown[]) => mockPair.fn(...args),
}));
const mockHosts = { add: jest.fn(async (_host: unknown) => [] as unknown[]) };
jest.mock('../src/hosts', () => ({
  addHost: (host: unknown) => mockHosts.add(host),
}));

jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    CameraView: (props: object) => React.createElement(View, props),
    useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn(async () => ({ granted: true }))],
  };
});

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import { Approval } from '../src/chat/Approval';
import { MacCard } from '../src/kit/widgets';
import { PairScreen } from '../src/screens/Pair';
import { allowSentHaptic, denyHaptic, holdCancelHaptic, tapHaptic } from '../src/haptic';
import { bindAllowSender, pendingAllows, resetPendingAllows, useArmedAction } from '../src/safeAllow';
import { loadPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';
import { Press, T } from '../src/kit';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const perm = (over: Partial<Permission> = {}): Permission => ({
  id: 'p1', sessionId: 's', tool: 'Bash', input: { command: 'ls' }, ts: 1, title: 'List files?',
  risk: { level: 'safe', reason: 'Reads a directory.' }, ...over,
} as Permission);

function connOf(fail = false): { conn: Connection; calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = [];
  const conn = {
    call: jest.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (fail && method === 'session.answerPermission') throw new Error('the Mac refused');
      return {};
    }),
  } as unknown as Connection;
  return { conn, calls };
}

function view(node: ReactElement) {
  return render(<SafeAreaProvider initialMetrics={frame}>{node}</SafeAreaProvider>);
}

function ArmHarness({ ms, ran }: { ms: number; ran: { n: number } }) {
  const armed = useArmedAction(ms);
  return (
    <>
      <T testID="armed-note">{armed.note ?? ''}</T>
      <Press testID="arm" label="arm" onPress={() => armed.arm('Later', () => { ran.n += 1; })}><T>arm</T></Press>
      <Press testID="arm-cancel" label="cancel" onPress={() => armed.cancel()}><T>cancel</T></Press>
    </>
  );
}

const goodCode = 'https://studio.tail1.ts.net/pair#ABCD2345';

describe('approval answers', () => {
  jest.setTimeout(30_000);
  const os = Platform.OS;
  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    resetPendingAllows();
    Platform.OS = os;
    mockHaptics.impact.mockClear();
    mockHaptics.note.mockClear();
    usePrs.setState({ byChat: {}, fixSentAt: {} });
    useApp.setState({ conn: 'online', hosts: null, offlineSince: null, homeAt: null });
  });

  it('skip denies with the default sentence, an empty answer is not sent, and Other alone is the answer', async () => {
    useApp.setState({ conn: 'online' });
    const question = perm({
      isQuestion: true, tool: 'AskUserQuestion', title: 'Which crop?',
      input: { questions: [{ question: 'Which crop?', multiSelect: false, options: [{ label: 'Rye' }, { label: 'Oat' }] }] },
    });
    const { conn, calls } = connOf();
    await view(<Approval p={question} sessionId="s" conn={conn} />);
    await fireEvent.press(screen.getByTestId('question-send'));
    expect(calls).toEqual([]);
    expect(screen.getByText(PHONE_REMOTE.app.formOnMac)).toBeTruthy();
    expect(screen.getByTestId('question-send').props.accessibilityState.disabled).toBe(false);
    await fireEvent.changeText(screen.getByTestId('question-other'), 'Barley');
    await fireEvent.press(screen.getByTestId('question-send'));
    expect(calls.at(-1)).toEqual(['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow', answers: { 'Which crop?': 'Barley' } }]);
    await cleanup();
    const skip = connOf();
    await view(<Approval p={question} sessionId="s" conn={skip.conn} />);
    await fireEvent.press(screen.getByTestId('question-skip'));
    expect(skip.calls.at(-1)).toEqual(['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'deny', message: PERMISSION_ANSWER.denyDefault }]);
  });

  it('stays quiet while the Mac is offline, and a thrown deny leaves the button usable', async () => {
    useApp.setState({ conn: 'offline' });
    const question = perm({
      isQuestion: true, tool: 'AskUserQuestion',
      input: { questions: [{ question: 'Which crop?', multiSelect: false, options: [{ label: 'Rye' }] }] },
    });
    const offline = connOf();
    await view(<Approval p={question} sessionId="s" conn={offline.conn} />);
    expect(screen.getByTestId('approval-offline')).toHaveTextContent(PHONE_NATIVE.approval.offline);
    expect(screen.getByTestId('question-send').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('question-skip'));
    expect(offline.calls).toEqual([]);
    await cleanup();
    useApp.setState({ conn: 'online' });
    const refused = connOf(true);
    await view(<Approval p={perm()} sessionId="s" conn={refused.conn} />);
    await fireEvent.press(screen.getByTestId('deny'));
    expect(screen.getByText('the Mac refused')).toBeTruthy();
    expect(screen.getByTestId('deny').props.accessibilityState.disabled).toBe(false);
  });

  it('trims a deny note and sends the default sentence when the note is blank', async () => {
    useApp.setState({ conn: 'online' });
    const { conn, calls } = connOf();
    await view(<Approval p={perm()} sessionId="s" conn={conn} />);
    await fireEvent(screen.getByTestId('deny'), 'longPress');
    await fireEvent.changeText(screen.getByTestId('deny-note-field'), '  stop the crop  ');
    await fireEvent.press(screen.getByTestId('deny-note-send'));
    const note = calls.at(-1)?.[1] as { message?: string; decision?: string };
    expect(note.decision).toBe('deny');
    expect(note.message).toBe(`${PERMISSION_ANSWER.denyReasonPrefix}\nstop the crop`);
    await cleanup();
    const blank = connOf();
    await view(<Approval p={perm()} sessionId="s" conn={blank.conn} />);
    await fireEvent(screen.getByTestId('deny'), 'longPress');
    await fireEvent.press(screen.getByTestId('deny-note-send'));
    expect(blank.calls.at(-1)?.[1]).toMatchObject({ decision: 'deny', message: PERMISSION_ANSWER.denyDefault });
  });

  it('says a form has to be answered on the Mac and does not offer Allow', async () => {
    useApp.setState({ conn: 'online' });
    await view(<Approval p={perm({ elicitation: { url: 'https://mac.example/form' } as never, isQuestion: false })} sessionId="s" conn={connOf().conn} />);
    expect(screen.getByText(PHONE_REMOTE.app.formOnMac)).toBeTruthy();
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('deny')).toBeNull();
  });

  it('sends Run now once, and undoing a batch sends nothing', async () => {
    jest.useFakeTimers();
    useApp.setState({ conn: 'online' });
    const sent: string[] = [];
    const { conn } = connOf();
    await view(<Approval p={perm()} sessionId="s" conn={conn} />);
    bindAllowSender((item) => { sent.push(item.requestId); });
    await fireEvent.press(screen.getByTestId('allow'));
    expect(sent).toEqual([]);
    await fireEvent.press(screen.getByTestId('allow-run-now'));
    expect(sent).toEqual(['p1']);
    expect(screen.queryByTestId('allow-run-now')).toBeNull();
    expect(sent).toEqual(['p1']);
    await act(async () => { jest.advanceTimersByTime(APPROVAL_FLOW.undoMs + 50); });
    expect(sent).toEqual(['p1']);
    resetPendingAllows();
    sent.length = 0;
    bindAllowSender((item) => { sent.push(item.requestId); });
    await act(async () => { pendingAllows.pressAllowAll([{ requestId: 'a', sessionId: 's' }, { requestId: 'b', sessionId: 's' }]); });
    await fireEvent.press(screen.getByTestId('allow-undo-btn'));
    await act(async () => { jest.advanceTimersByTime(APPROVAL_FLOW.undoMs + 50); });
    expect(sent).toEqual([]);
    expect(pendingAllows.list()).toEqual([]);
  });

  it('runs an armed action after the wait, and cancel or leaving the screen drops it', async () => {
    jest.useFakeTimers();
    const ran = { n: 0 };
    const shown = await view(<ArmHarness ms={1000} ran={ran} />);
    await fireEvent.press(screen.getByTestId('arm'));
    expect(screen.getByTestId('armed-note')).toHaveTextContent('Later');
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(ran.n).toBe(1);
    await fireEvent.press(screen.getByTestId('arm'));
    await fireEvent.press(screen.getByTestId('arm-cancel'));
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(ran.n).toBe(1);
    expect(screen.getByTestId('armed-note')).toHaveTextContent('');
    await fireEvent.press(screen.getByTestId('arm'));
    await shown.unmount();
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(ran.n).toBe(1);
  });
});

describe('Mac card, pairing scans, a loaded pull request, and haptics', () => {
  jest.setTimeout(30_000);
  const os = Platform.OS;
  afterEach(async () => {
    await cleanup();
    Platform.OS = os;
    mockHaptics.impact.mockClear();
    mockHaptics.note.mockClear();
    usePrs.setState({ byChat: {}, fixSentAt: {} });
  });

  it('names the Mac without its port and says connected, connecting, offline, or removed', async () => {
    const retry = jest.fn();
    const again = jest.fn();
    const open = jest.fn();
    useApp.setState({ hosts: [{ origin: 'https://studio.tail1.ts.net', deviceId: 'd', token: 'ab'.repeat(32), label: 'studio.tail1.ts.net:8443', pairedAt: 1 }], conn: 'online', offlineSince: null, homeAt: null });
    await view(<MacCard onRetry={retry} onPairAgain={again} onOpen={open} />);
    expect(screen.getByText('studio.tail1.ts.net')).toBeTruthy();
    expect(screen.getByTestId('mac-card-state')).toHaveTextContent(PHONE_NATIVE.mac.connected);
    await act(async () => { useApp.setState({ conn: 'connecting' }); });
    expect(screen.getByTestId('mac-card-state')).toHaveTextContent(PHONE_NATIVE.mac.connecting);
    await act(async () => { useApp.setState({ conn: 'offline', offlineSince: Date.UTC(2026, 0, 2, 15, 4), homeAt: Date.UTC(2026, 0, 2, 15, 1) }); });
    expect(screen.getByTestId('mac-card-state')).toHaveTextContent(new RegExp(PHONE_NATIVE.mac.offline));
    expect(screen.getByTestId('mac-card-lists')).toHaveTextContent(/Lists below are from/);
    await fireEvent.press(screen.getByTestId('mac-card-retry'));
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => { useApp.setState({ conn: 'unpaired', homeAt: null }); });
    expect(screen.getByTestId('mac-card-state')).toHaveTextContent(PHONE_NATIVE.mac.removed);
    await fireEvent.press(screen.getByTestId('pair-again'));
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('ignores a scan that is not a pairing code, a second scan while the first is in flight, and a Keychain failure', async () => {
    mockPair.fn.mockReset();
    mockHosts.add.mockReset();
    useApp.setState({ hosts: [], conn: 'unpaired' });
    await view(<PairScreen />);
    await fireEvent.press(screen.getByTestId('pair-scan'));
    const camera = screen.getByTestId('pair-camera');
    await fireEvent(camera, 'barcodeScanned', { data: 'not-a-code' });
    expect(mockPair.fn).not.toHaveBeenCalled();
    expect(screen.getByText(PHONE_REMOTE.native.copy.notAPairingCode)).toBeTruthy();
    let release: (value: unknown) => void = () => undefined;
    mockPair.fn.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await act(() => {
      camera.props.onBarcodeScanned({ data: goodCode });
      camera.props.onBarcodeScanned({ data: goodCode });
    });
    expect(mockPair.fn).toHaveBeenCalledTimes(1);
    await act(async () => { release({ ok: false, error: 'failed' }); });
    await cleanup();
    mockPair.fn.mockResolvedValue({ ok: true, host: { origin: 'https://studio.tail1.ts.net', deviceId: 'd', token: 'ab'.repeat(32), label: 'studio', pairedAt: 1 } });
    mockHosts.add.mockRejectedValue(new Error('denied'));
    await view(<PairScreen />);
    await fireEvent.press(screen.getByTestId('pair-scan'));
    await fireEvent(screen.getByTestId('pair-camera'), 'barcodeScanned', { data: goodCode });
    expect(screen.getByText(new RegExp(PHONE_REMOTE.native.copy.keychainFailed))).toBeTruthy();
  });

  it('does not wipe a pull request already loaded when a later checks read throws', async () => {
    const pr = { number: 12, url: 'https://github.com/emberyard/idx/pull/12', title: 'Crop', base: 'dev', head: 'crop', draft: false, mergeable: true };
    usePrs.setState({ byChat: { s: { pr: pr as never, checks: [], loaded: true } }, fixSentAt: {} });
    const conn = { call: jest.fn(async () => { throw new Error('pr.checks down'); }) } as unknown as Connection;
    await loadPr(conn, 's');
    expect(usePrs.getState().byChat.s?.pr).toMatchObject({ number: 12 });
    expect(usePrs.getState().byChat.s?.loaded).toBe(true);
    usePrs.setState({ byChat: {}, fixSentAt: {} });
    await loadPr(conn, 'fresh');
    expect(usePrs.getState().byChat.fresh).toEqual({ pr: null, checks: [], loaded: true });
  });

  it('uses the iPhone haptics, and on Android only Deny vibrates', () => {
    Platform.OS = 'ios';
    allowSentHaptic();
    holdCancelHaptic();
    tapHaptic();
    expect(mockHaptics.note).toHaveBeenCalledWith('success');
    expect(mockHaptics.note).toHaveBeenCalledWith('warning');
    expect(mockHaptics.impact).toHaveBeenCalledWith('light');
    mockHaptics.note.mockClear();
    mockHaptics.impact.mockClear();
    const vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => true);
    Platform.OS = 'android';
    denyHaptic();
    allowSentHaptic();
    holdCancelHaptic();
    tapHaptic();
    expect(vibrate).toHaveBeenCalledWith(PHONE_V2.hapticMs);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(mockHaptics.note).not.toHaveBeenCalled();
    vibrate.mockRestore();
  });
});
