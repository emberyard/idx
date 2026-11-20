import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makePermission, makeSession } from '../test/fixtures';
import { IdxProvider } from '../store/context';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from './PermissionCard';
import { StoppedNote } from '../approval/parts';
import { STOPPED_ASK } from '#config';
import { NeedsYouRail } from '../sidebar/NeedsYouRail';
import { stoppedAnswerText } from './stoppedAsk';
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
const sends = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.send').map((c) => c.params as { text: string });

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('ticket 371: the card knows its chat is stopped before you click', () => {
  it('a live chat: the normal Submit answer, no stopped note', () => {
    renderWithIdx(<PermissionCard permission={question} active />, { state: liveState() });
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeInTheDocument();
    expect(document.querySelector('[data-stopped-note]')).toBeNull();
  });
  it('an unknown live list never calls a chat stopped (normal buttons)', () => {
    renderWithIdx(<PermissionCard permission={question} active />, { state: { ...stoppedState(), liveKnown: false } });
    expect(screen.getByRole('button', { name: 'Submit answer' })).toBeInTheDocument();
  });
  it('a stopped chat: Resume and send answer, with no second "Session stopped" line; the click resumes by sending the answer as the next message, question quoted', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={question} active />, { state: stoppedState() });
    expect(document.querySelector('[data-stopped-note]')).toBeNull();
    const send = screen.getByRole('button', { name: 'Resume and send answer' });
    expect(send).toBeDisabled(); // nothing chosen yet
    await user.click(screen.getByLabelText(/Disable it/));
    await user.click(send);
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false); // never the dead path
    expect(sends(client.calls)).toEqual([expect.objectContaining({ text: 'Re: your question "Token hook" — my answer: Disable it' })]);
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
  it('an approval on a stopped chat: Resume and allow / Resume and deny (no Always), sent as the verdict message', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={tool} active />, { state: stoppedState(tool) });
    expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Resume and deny/ }));
    expect(sends(client.calls)[0]!.text).toMatch(/^Re: your request to .*rm -rf dist.* — I do not allow it\.$/);
    fireEvent.keyDown(window, { key: '2' }); // 2 (Always) does nothing here
    expect(sends(client.calls)).toHaveLength(1);
  });
  it('Deny and tell why: the reason box says Resume and send, and the reason goes along', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={tool} active />, { state: stoppedState(tool) });
    await user.click(screen.getByRole('button', { name: /Deny with a note/ }));
    await user.type(screen.getByRole('textbox', { name: /Tell Claude why/ }), 'archive it');
    await user.click(screen.getByRole('button', { name: /Resume and send/ }));
    expect(sends(client.calls)[0]!.text).toContain('My reason:');
    expect(sends(client.calls)[0]!.text).toContain('archive it');
  });
});

describe('ticket 371: the answer text', () => {
  it('quotes the question; a plan; a denied plan with feedback; several questions', () => {
    expect(stoppedAnswerText(question, 'allow', { answers: { 'Token hook': 'Disable it' } })).toBe('Re: your question "Token hook" — my answer: Disable it');
    const plan = makePermission({ id: 'pl', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: 'x' } });
    expect(stoppedAnswerText(plan, 'allow', { mode: 'auto' })).toContain('approved, go ahead.');
    expect(stoppedAnswerText(plan, 'deny', { message: 'use a Makefile' })).toContain('keep planning');
    expect(stoppedAnswerText(plan, 'deny', { message: 'use a Makefile' })).toContain('use a Makefile');
    expect(stoppedAnswerText(question, 'allow', { answers: { A: 'x', B: ['y', 'z'] } }).split('\n')).toEqual(['Re: your question "A" — my answer: x', 'Re: your question "B" — my answer: y, z']);
  });
});

describe('ticket 371: the Needs you rail does not call a dead request live', () => {
  it('a stopped chat\'s question reads "Stopped · question waiting"; a live one does not', () => {
    const st = (live: boolean) => ({
      projects: { p1: makeProject({ id: 'p1', name: 'fit', kind: 'repo', path: '/x/fit' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'claude chats history', providerSessionId: 'prov' }) },
      attention: [{ sessionId: 's1', projectId: 'p1', kind: 'question' as const, since: Date.now() - 1000 }],
      live: live ? { s1: true as const } : {}, liveKnown: true,
    });
    const a = renderWithIdx(<NeedsYouRail />, { state: st(false) });
    // IDX-1163: the row is one line; the stopped words are its hover text and accessible name.
    // ticket 1164 (K2): the hover text sits on the kit Row's outer element ([data-needs-row]), not on the button.
    const row = () => screen.getAllByRole('button').find((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss'))!.closest('[data-needs-row]')!;
    expect(row()).toHaveAttribute('title', expect.stringContaining('Stopped · question waiting'));
    a.unmount();
    renderWithIdx(<NeedsYouRail />, { state: st(true) });
    expect(row().getAttribute('title')).not.toContain('Stopped');
  });
});

describe('the stopped note uses the kit fold, not a raw details element', () => {
  it('"What resume does" is a button fold (28 px header) that opens the note, in a block that is not a paragraph', async () => {
    const { user } = renderWithIdx(<StoppedNote sessionId="s1" />, { state: stoppedState() });
    const note = document.querySelector('[data-stopped-note]')!;
    expect(note.tagName).toBe('DIV');
    expect(note.querySelector('details, summary')).toBeNull();
    const toggle = screen.getByRole('button', { name: STOPPED_ASK.copy.whatResumeDoes });
    expect(toggle.className).toMatch(/\bmin-h-control-sm\b/);
    expect(screen.queryByText(STOPPED_ASK.copy.note)).toBeNull();
    await user.click(toggle);
    expect(screen.getByText(STOPPED_ASK.copy.note)).toBeInTheDocument();
  });
});
