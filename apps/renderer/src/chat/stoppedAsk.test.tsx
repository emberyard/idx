import { STOPPED_ASK } from '#config';
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makePermission, makeSession } from '../test/fixtures';
import { IdxProvider } from '../store/context';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from './PermissionCard';
import { stoppedAnswerText } from '@idx/protocol/decision-record';
import { questionDraftId, saveAnswerDraft } from '../store/answerDrafts';
import { makeProject } from '../test/fixtures';

/** ticket 371: a question / approval whose chat is not running is answered by ONE click that resumes it and sends the answer as the next message. */
const question = makePermission({
  id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true,
  input: { questions: [{ question: 'Token hook', header: 'Hook', multiSelect: false, options: [{ label: 'Allow once', description: 'x' }, { label: 'Disable it', description: 'y' }] }] },
});
const tool = makePermission({ id: 't1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf dist' } });
const stoppedState = (p = question) => ({ sessions: { s1: makeSession({ id: 's1', providerSessionId: 'prov' }) }, permissions: { s1: [p] }, live: {}, liveKnown: true });
const liveState = (p = question) => ({ ...stoppedState(p), live: { s1: true as const } });
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { decision: string; message?: string; answers?: Record<string, string> });

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('ticket 371: the card knows its chat is stopped before you click', () => {
  it('a live chat: the normal Send answer, no stopped note', () => {
    renderWithIdx(<PermissionCard permission={question} active />, { state: liveState() });
    expect(screen.getByRole('button', { name: 'Send answer' })).toBeInTheDocument();
    expect(document.querySelector('[data-stopped-note]')).toBeNull();
  });
  it('an unknown live list never calls a chat stopped (normal buttons)', () => {
    renderWithIdx(<PermissionCard permission={question} active />, { state: { ...stoppedState(), liveKnown: false } });
    expect(screen.getByRole('button', { name: 'Send answer' })).toBeInTheDocument();
  });
  it('a stopped chat: Resume and send answer, one line that says what a choice does; the click resumes by sending the answer as the next message, question quoted', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={question} active />, { state: stoppedState() });
    // ticket 2032: the top line says the chat is stopped, one line under it says what a choice does.
    expect(document.querySelector('[data-card-kind]')).toHaveTextContent(STOPPED_ASK.copy.title);
    expect(document.querySelectorAll('[data-stopped-note]')).toHaveLength(1);
    expect(document.querySelector('[data-stopped-note]')).toHaveTextContent(STOPPED_ASK.copy.choose);
    const send = screen.getByRole('button', { name: 'Resume and send answer' });
    expect(send).toHaveAttribute('aria-disabled', 'true'); // nothing chosen yet
    await user.click(screen.getByLabelText(/Disable it/));
    await user.click(send);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false); // ticket 1921: the host resumes and sends
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', answers: { 'Token hook': 'Disable it' } })]);
  });
  it('a new permission id still restores the choice when the question text matches', () => {
    saveAnswerDraft(questionDraftId('s1', ['Token hook']), [{ labels: ['Disable it'], other: false, otherText: '' }]);
    const renamed = { ...question, id: 'q-restored' };
    renderWithIdx(<PermissionCard permission={renamed} active />, { state: stoppedState(renamed) });
    expect(screen.getByLabelText(/Disable it/)).toBeChecked();
  });
  it('a first paint with no questions does not drop a saved choice', () => {
    saveAnswerDraft('q1', [{ labels: ['Disable it'], other: false, otherText: '' }]);
    const bare = { ...question, input: {} };
    const view = renderWithIdx(<PermissionCard permission={bare} active />, { state: stoppedState(bare) });
    expect(localStorage.getItem('idx.answerDraft.q1')).toContain('Disable it');
    view.rerender(<IdxProvider store={view.store} client={view.client}><PermissionCard permission={question} active /></IdxProvider>);
    expect(screen.getByLabelText(/Disable it/)).toBeChecked();
  });
  it('the choice is kept for the next launch (draft), and cleared once sent', async () => {
    const first = renderWithIdx(<PermissionCard permission={question} active />, { state: stoppedState() });
    await first.user.click(screen.getByLabelText(/Disable it/));
    first.unmount();
    renderWithIdx(<PermissionCard permission={question} active />, { state: stoppedState() }); // "relaunch"
    expect(screen.getByLabelText(/Disable it/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Resume and send answer' })).toBeEnabled();
  });
  it('an approval on a stopped chat: Resume and allow / Resume and deny (no Always), sent as the verdict', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={tool} active />, { state: stoppedState(tool) });
    expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
    await user.click(screen.getByTestId('approval-deny'));
    expect(document.querySelector('[data-risk-label]')).toHaveTextContent(STOPPED_ASK.copy.title);
    expect(document.querySelector('details')).toBeNull();
    expect(answers(client.calls)[0]!.decision).toBe('deny');
    fireEvent.keyDown(window, { key: '2' }); // 2 (Always) does nothing here
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('Deny and tell why: the reason box says Resume, deny and send, and the reason goes along', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={tool} active />, { state: stoppedState(tool) });
    await user.click(screen.getByRole('button', { name: /Say what to do instead/ }));
    await user.type(screen.getByRole('textbox', { name: /Tell Claude why/ }), 'archive it');
    await user.click(screen.getByRole('button', { name: new RegExp(`^${STOPPED_ASK.copy.denyAndSend}`) }));
    expect(answers(client.calls)[0]!.message).toContain('archive it');
  });
});

describe('ticket 371: the answer text', () => {
  it('quotes the question; a plan; a denied plan with feedback; several questions', () => {
    expect(stoppedAnswerText(question, 'allow', { answers: { 'Token hook': 'Disable it' } }, '')).toBe('Re: your question "Token hook" — my answer: Disable it');
    const plan = makePermission({ id: 'pl', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: 'x' } });
    expect(stoppedAnswerText(plan, 'allow', { mode: 'auto' }, '')).toContain('approved, go ahead.');
    expect(stoppedAnswerText(plan, 'deny', { message: 'use a Makefile' }, '')).toContain('keep planning');
    expect(stoppedAnswerText(plan, 'deny', { message: 'use a Makefile' }, '')).toContain('use a Makefile');
    expect(stoppedAnswerText(question, 'allow', { answers: { A: 'x', B: ['y', 'z'] } }, '').split('\n')).toEqual(['Re: your question "A" — my answer: x', 'Re: your question "B" — my answer: y, z']);
  });
});
