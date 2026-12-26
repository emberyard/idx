import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { APPROVAL_TEST_IDS, type Connection } from '@idx/phone-core';
import { WORDS } from '@idx/protocol/config';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { Approval } from '../src/chat/Approval';
import { resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';
import { dropMac, liveMac } from './liveMac';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ask = (questions: unknown[], over: Partial<Permission> = {}): Permission =>
  ({ id: 'p1', tool: 'AskUserQuestion', isQuestion: true, input: { questions }, title: 'A question', ...over } as unknown as Permission);
const two = [
  { question: 'Which crop?', multiSelect: false, options: [{ label: 'Rye' }, { label: 'Oat' }] },
  { question: 'Which size?', multiSelect: false, options: [{ label: 'Small' }, { label: 'Large' }] },
];
const mount = async (p: Permission) => {
  const calls: Array<[string, unknown]> = [];
  // Before it sends, the app reads what still waits (not a call of the person's, so not listed).
  const conn = { call: jest.fn(async (m: string, x: unknown) => { if (m === 'session.messages') return { messages: [], pendingPermissions: [p] }; calls.push([m, x]); return {}; }) } as unknown as Connection;
  useApp.setState({ conn: 'online' });
  liveMac(conn);
  await render(<SafeAreaProvider initialMetrics={frame}><Approval p={p} sessionId="s" conn={conn} /></SafeAreaProvider>);
  return calls;
};

describe('IDX-1817 N13: one question at a time, then review', () => {
  afterEach(async () => { await cleanup(); resetPendingAllows(); dropMac(); });

  it('shows one question; picking sends nothing; Next needs an answer; review lists both; Send answers sends once', async () => {
    const calls = await mount(ask(two));
    expect(screen.getByTestId('question-step')).toHaveTextContent(WORDS.question.pick(1, 2, false));
    expect(screen.queryByText('Which size?')).toBeNull();
    expect(screen.getByTestId('question-next').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('answer-1'));
    expect(calls).toEqual([]);
    await fireEvent.press(screen.getByTestId('question-next'));
    expect(screen.getByTestId('question-step')).toHaveTextContent(WORDS.question.pick(2, 2, false));
    await fireEvent.press(screen.getByTestId('answer-0'));
    await fireEvent.press(screen.getByTestId('question-next'));
    expect(screen.getByTestId('question-review')).toBeTruthy();
    expect(screen.getByText('Oat')).toBeTruthy();
    expect(screen.getByText('Small')).toBeTruthy();
    expect(calls).toEqual([]);
    await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.questionSend)); });
    expect(calls).toEqual([['session.answerPermission', { id: 's', permissionId: 'p1', decision: 'allow', answers: { 'Which crop?': 'Oat', 'Which size?': 'Small' } }]]);
  });

  it('Back keeps the earlier pick, and a review row jumps to its question', async () => {
    await mount(ask(two, { id: 'p2' })); // its own request: what was picked is kept per request
    await fireEvent.press(screen.getByTestId('answer-0'));
    await fireEvent.press(screen.getByTestId('question-next'));
    await fireEvent.press(screen.getByTestId('question-back'));
    expect(screen.getByTestId('answer-0').props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByTestId('question-next'));
    await act(async () => { await fireEvent.press(screen.getByTestId('answer-1')); });
    await fireEvent.press(screen.getByTestId('question-next'));
    await fireEvent.press(screen.getByTestId('review-0'));
    expect(screen.getByTestId('question-step')).toHaveTextContent(WORDS.question.pick(1, 2, false));
  });

  it('one question keeps the single Answer step; a form says it waits on the Mac and has no answer buttons', async () => {
    const calls = await mount(ask([two[0]]));
    expect(screen.queryByTestId('question-step')).toBeNull();
    await fireEvent.press(screen.getByTestId('answer-0'));
    expect(calls).toEqual([]);
    await act(async () => { await fireEvent.press(screen.getByTestId(APPROVAL_TEST_IDS.questionSend)); });
    expect(calls).toHaveLength(1);
    await cleanup();
    await mount(ask([], { isQuestion: false, elicitation: { kind: 'form' } } as unknown as Partial<Permission>));
    expect(screen.getByTestId('form-on-mac')).toHaveTextContent(PHONE_NATIVE.approval.formOnMac);
    expect(screen.queryByTestId(APPROVAL_TEST_IDS.questionSend)).toBeNull();
  });
});
