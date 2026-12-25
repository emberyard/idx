import { SENDING, SEND_MENU, sendingCopyFor } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makePermission, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { keyIntent } from './logic';

type Kind = 'claude' | 'gemini' | 'grok' | 'cursor';
const state = (status: 'idle' | 'working' | 'needs_you', extra = {}, kind: Kind = 'claude') => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, kind, ...(kind === 'grok' ? { profileId: 'grok' } : {}) }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
const calls = (c: { method: string }[]) => c.filter((x) => x.method.startsWith('session.') && !x.method.startsWith('session.models') && x.method !== 'session.contextChanges');
const box = () => screen.getByRole('textbox', { name: 'Message' });
const waiting = (extra = {}) => ({ permissions: { s1: [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf build' } })] }, ...extra });
const question = () => ({
  permissions: { s1: [makePermission({ id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which folder?', header: 'Folder', multiSelect: false, options: [{ label: 'cache', description: '' }, { label: 'build', description: '' }] }] } })] },
});

describe('ticket 199: keys while a turn runs', () => {
  const ctx = { working: true, menuOpen: false, caretAtStart: false, caretAtEnd: true, empty: false, browsingHistory: false };
  const key = (o: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => ({ key: 'Enter', shiftKey: false, metaKey: false, isComposing: false, ...o });
  it('Enter sends (queue), ⌃↵ sends now, ⌘↵ redirects; idle chats just send; Shift+Enter is a new line', () => {
    expect(keyIntent(key({}), ctx)).toBe('queue');
    expect(keyIntent(key({ ctrlKey: true }), ctx)).toBe('now');
    expect(keyIntent(key({ metaKey: true }), ctx)).toBe('redirect');
    expect(keyIntent(key({ ctrlKey: true }), { ...ctx, working: false })).toBe('send');
    expect(keyIntent(key({ metaKey: true }), { ...ctx, working: false })).toBe('send');
    expect(keyIntent(key({ shiftKey: true, ctrlKey: true }), ctx)).toBe('none');
  });
  it('the hint stays off the toolbar; the probe still names this CLI', () => {
    const { unmount } = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-description', sendingCopyFor('claude').hint);
    expect(screen.getByRole('form', { name: 'Composer' })).not.toHaveAttribute('title');
    unmount();
    renderWithIdx(<Composer />, { state: state('working', {}, 'gemini') });
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-description', sendingCopyFor('gemini').hint);
    expect(screen.queryByText(/send now/)).toBeNull();
  });
});

describe('ticket 199: Send, Send now and Redirect on a working Claude chat', () => {
  it('Enter sends a plain message (the host folds it into the turn)', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(box(), 'also the tests{Enter}');
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'also the tests', attachments: [], clientId: expect.any(String) } }]);
    expect(box()).toHaveValue('');
  });
  it('⌃↵ sends now (delivery "now"), once, with no stop and no confirm', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(box(), 'change of plan{Control>}{Enter}{/Control}');
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'change of plan', attachments: [], delivery: 'now', clientId: expect.any(String) } }]);
    expect(box()).toHaveValue('');
  });
  it('IDX-1579: exactly two round buttons (Send, Stop) while a reply runs; Send now sits in the Send menu (right-click) and does the same as ⌃↵', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(box(), 'now please');
    const group = document.querySelector('[data-actions]') as HTMLElement;
    expect(within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Send', 'Stop']);
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
    await user.hover(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(`${SEND_MENU.copy.holdHint}: ${SENDING.names.sendNow}`);
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Send' }) });
    const menu = await screen.findByRole('menu', { name: SEND_MENU.copy.label });
    expect(within(menu).getByRole('menuitem', { name: new RegExp(SENDING.names.sendNow) })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: /Correct course/ })).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: new RegExp(SENDING.names.sendNow) }));
    expect(calls(client.calls)[0]).toMatchObject({ params: { delivery: 'now' } });
  });
  it('IDX-1579: pressing and holding Send opens the menu and sends nothing; a plain click still sends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
      await user.type(box(), 'hold test');
      const send = screen.getByRole('button', { name: 'Send' });
      await user.pointer({ keys: '[MouseLeft>]', target: send });
      await act(async () => { await vi.advanceTimersByTimeAsync(SEND_MENU.holdMs + 50); });
      await user.pointer({ keys: '[/MouseLeft]' });
      expect(await screen.findByRole('menu', { name: SEND_MENU.copy.label })).toBeInTheDocument();
      expect(calls(client.calls)).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it('IDX-1579: no menu on an idle chat; Gemini keeps Send now in the menu, dimmed with the reason', async () => {
    const idle = renderWithIdx(<Composer />, { state: state('idle') });
    await idle.user.type(box(), 'hello');
    await idle.user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Send' }) });
    expect(screen.queryByRole('menu')).toBeNull();
    idle.unmount();
    const g = renderWithIdx(<Composer />, { state: state('working', {}, 'gemini') });
    await g.user.type(box(), 'later');
    await g.user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Queue' }) });
    const item = within(await screen.findByRole('menu')).getByRole('menuitem', { name: new RegExp(SENDING.names.sendNow) });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });
  it('⌘↵ redirects: one send with delivery "redirect"', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(box(), 'stop that{Meta>}{Enter}{Enter}{/Meta}');
    expect(calls(client.calls).map((c) => c.method)).toEqual(['session.send']);
    expect(calls(client.calls)[0]).toMatchObject({ params: { sessionId: 's1', delivery: 'redirect' } });
  });
  it('on an idle chat ⌃↵ is just Send: no delivery flag', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    await user.type(box(), 'hello{Control>}{Enter}{/Control}');
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'hello', attachments: [], clientId: expect.any(String) } }]);
  });
  it('ticket 663: a send the host refuses stays as a bubble marked not sent, with the reason (never lost, never two copies)', async () => {
    const { user, client, store } = renderWithIdx(<Composer />, { state: state('working') });
    client.handlers['session.send'] = () => { throw new Error('claude refused it'); };
    await user.type(box(), 'important words{Control>}{Enter}{/Control}');
    await waitFor(() => expect(store.getState().outgoing['s1']).toMatchObject([{ text: 'important words', state: 'failed', error: 'claude refused it' }]));
    expect(box()).toHaveValue('');
  });
});

describe('ticket 199: Gemini cannot take a message mid-turn, and says so', () => {
  it('Enter queues (labelled Queue); ⌃↵ does nothing but explain; there is no Send now button', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working', {}, 'gemini') });
    await user.type(box(), 'later{Control>}{Enter}{/Control}');
    expect(calls(client.calls)).toEqual([]);
    expect(box()).toHaveValue('later');
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    expect(calls(client.calls)).toHaveLength(1);
    expect(calls(client.calls)[0]).toMatchObject({ method: 'session.send' });
    expect(JSON.stringify(calls(client.calls)[0])).not.toContain('"delivery"');
  });
});

describe('IDX-505: Grok queues a message itself, and says Grok', () => {
  it('Enter sends at once (labelled Queue), the hint and tooltip say Grok, there is no Send now, and the composer never names another CLI', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working', { profiles: [makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' })] }, 'grok') });
    expect(screen.getByRole('form', { name: 'Composer' })).toHaveAttribute('aria-description', sendingCopyFor('grok').hint);
    expect(screen.getByRole('form', { name: 'Composer' })).not.toHaveAttribute('title');
    await user.type(box(), 'later{Control>}{Enter}{/Control}');
    expect(calls(client.calls)).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
    await user.hover(screen.getByRole('button', { name: 'Queue' }));
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Grok queues it');
    expect(tip.textContent).not.toMatch(/Gemini|Claude|Cursor/);
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    expect(calls(client.calls)).toHaveLength(1);
    expect(calls(client.calls)[0]).toMatchObject({ method: 'session.send' });
    expect(JSON.stringify(calls(client.calls)[0])).not.toContain('"delivery"');
  });
});

describe('ticket 199: a message typed while an approval waits', () => {
  it('Enter asks first and sends nothing; the text stays and the keyboard stays in the message box', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'use the cache folder{Enter}');
    const bar = screen.getByTestId('send-choice');
    expect(bar).toHaveTextContent(SENDING.blocked.approvalTitle);
    expect(calls(client.calls)).toEqual([]);
    expect(box()).toHaveValue('use the cache folder');
    expect(box()).toHaveFocus();
    expect(within(bar).getByRole('button', { name: /Send anyway/ })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: /Answer the card first/ })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: SENDING.blocked.useAsAnswer })).toBeNull(); // not a question
  });
  it('Enter again is "Send anyway": a plain send, no approval is given, the card is untouched', async () => {
    const { user, client, store } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'use the cache folder{Enter}{Enter}');
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'use the cache folder', attachments: [], clientId: expect.any(String) } }]);
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
    expect(store.getState().permissions.s1).toHaveLength(1);
    expect(screen.queryByTestId('send-choice')).toBeNull();
    expect(box()).toHaveValue('');
  });
  it('⌃↵ offers "Skip the card and send now"; a second ⌃↵ sends with delivery "now" (the card is dismissed by the agent, never approved)', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'skip it{Control>}{Enter}{/Control}');
    expect(screen.getByTestId('send-choice')).toHaveAttribute('data-mode', 'now');
    expect(calls(client.calls)).toEqual([]);
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'skip it', attachments: [], delivery: 'now', clientId: expect.any(String) } }]);
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
  });
  it('Esc is "Answer the card first": the bar closes, the text stays, the card takes the keyboard', async () => {
    const { user, client } = renderWithIdx(
      <>
        <section data-permission-card="s1" tabIndex={-1} aria-label="card">card</section>
        <Composer />
      </>,
      { state: state('needs_you', waiting()) },
    );
    await user.type(box(), 'wait{Enter}');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('send-choice')).toBeNull();
    expect(box()).toHaveValue('wait');
    expect(screen.getByLabelText('card')).toHaveFocus();
    expect(calls(client.calls)).toEqual([]);
  });
  it('the bar goes away by itself once the card is answered, and the box has the keyboard back', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'wait{Enter}');
    expect(screen.getByTestId('send-choice')).toBeInTheDocument();
    act(() => store.setState((s) => ({ permissions: { ...s.permissions, s1: [] }, sessions: { s1: { ...s.sessions.s1!, status: 'working' } } })));
    expect(screen.queryByTestId('send-choice')).toBeNull();
    expect(box()).toHaveValue('wait');
  });
  it('the button "Send anyway" works with the mouse too, and the bar says nothing is approved', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'mouse path{Enter}');
    expect(screen.getByTestId('send-choice')).toHaveTextContent(SENDING.blocked.sendAnywayDetail);
    await user.click(screen.getByRole('button', { name: /Send anyway/ }));
    expect(calls(client.calls)).toHaveLength(1);
  });
  it('typing never changes the card', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('needs_you', waiting()) });
    await user.type(box(), 'x{Enter}{Enter}');
    expect(store.getState().permissions.s1![0]!.id).toBe('perm1');
  });
});

describe('ticket 199: a message typed while a question waits', () => {
  it('a single question can take the typed text as its answer (an explicit button, never the default)', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', question()) });
    await user.type(box(), 'the shared one{Enter}');
    const bar = screen.getByTestId('send-choice');
    expect(bar).toHaveTextContent(SENDING.blocked.questionTitle);
    await user.click(within(bar).getByRole('button', { name: SENDING.blocked.useAsAnswer }));
    expect(client.calls.find((c) => c.method === 'session.answerPermission')).toMatchObject({
      params: { sessionId: 's1', permissionId: 'q1', decision: 'allow', answers: { 'Which folder?': 'the shared one' } },
    });
    expect(box()).toHaveValue('');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(box()).toHaveFocus();
  });
  it('IDX-1407: Enter on a question does not answer it and does not leave the text stuck behind it: the second Enter skips the question and sends now', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', question()) });
    await user.type(box(), 'hmm{Enter}');
    const bar = screen.getByTestId('send-choice');
    expect(bar).toHaveAttribute('data-mode', 'now');
    expect(within(bar).getByRole('button', { name: new RegExp(SENDING.blocked.dontAnswer) })).toHaveAttribute('data-enter', 'true');
    expect(calls(client.calls)).toEqual([]);
    await user.keyboard('{Enter}');
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'hmm', attachments: [], delivery: 'now', clientId: expect.any(String) } }]);
  });
  it('IDX-1407: the placeholder says the question can be skipped by typing (Claude)', () => {
    renderWithIdx(<Composer />, { state: state('needs_you', question()) });
    expect(box()).toHaveAttribute('placeholder', SENDING.waitingQuestionPlaceholder);
  });
  it('IDX-1407: a CLI that cannot skip a card (Cursor) keeps Send anyway on Enter: Enter Enter queues, never a refused Send now', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', question(), 'cursor') });
    expect(box()).toHaveAttribute('placeholder', SENDING.waitingPlaceholder);
    await user.type(box(), 'hmm{Enter}');
    expect(screen.getByTestId('send-choice')).toHaveAttribute('data-mode', 'queue');
    await user.keyboard('{Enter}');
    const sends = calls(client.calls);
    expect(sends).toHaveLength(1);
    expect(JSON.stringify(sends[0])).not.toContain('"delivery":"now"');
  });
  it('ticket 2003: one question and typed words leave two choices; with several questions Send anyway is there by mouse and only queues', async () => {
    const one = renderWithIdx(<Composer />, { state: state('needs_you', question()) });
    await one.user.type(box(), 'later{Enter}');
    const words = within(screen.getByTestId('send-choice')).getAllByRole('button').map((b) => b.getAttribute('data-choice'));
    expect(words).toEqual(['use-as-answer', 'skip-card', 'answer-first']);
    one.unmount();
    const two = { permissions: { s1: [makePermission({ id: 'q2', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'A?', options: [] }, { question: 'B?', options: [] }] } })] } };
    const { user, client } = renderWithIdx(<Composer />, { state: state('needs_you', two) });
    await user.clear(box());
    await user.type(box(), 'later{Enter}');
    await user.click(screen.getByRole('button', { name: new RegExp(SENDING.blocked.sendAnyway) }));
    expect(calls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: 'later', attachments: [], clientId: expect.any(String) } }]);
  });
  it('with several questions the text cannot be "the answer": the button is not offered', async () => {
    const two = { permissions: { s1: [makePermission({ id: 'q2', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'A?', options: [] }, { question: 'B?', options: [] }] } })] } };
    const { user } = renderWithIdx(<Composer />, { state: state('needs_you', two) });
    await user.type(box(), 'text{Enter}');
    expect(within(screen.getByTestId('send-choice')).queryByRole('button', { name: SENDING.blocked.useAsAnswer })).toBeNull();
  });
});

describe('ticket 199: a chat open in a terminal', () => {
  it('the message box is locked: no key sends anything, the text a person had stays for after Return to chat', async () => {
    const handed = { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', handoff: { terminalId: 't1', since: 1 } }) } };
    const { client } = renderWithIdx(<Composer />, { state: state('working', handed) });
    expect(box()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
    expect(calls(client.calls)).toEqual([]);
  });
});
