import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EDIT_PROMPT } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';

// IDX-1183 (UX-31): edit a prompt in its own bubble, Enter resends, Esc cancels; real keys and clicks.
const msgs = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('first prompt')] }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [textPart('first answer')] }),
  makeMessage({ id: 'u2', sessionId: 's1', role: 'user', ts: 3, parts: [textPart('refactor the parser')] }),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', ts: 4, parts: [textPart('done, parser refactored')] }),
];
const state = (status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov' }) }, messages: { s1: msgs },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const setup = (status: 'idle' | 'working' = 'idle') => {
  const r = renderWithIdx(<Transcript sessionId="s1" />, { state: state(status) });
  (r.client.handlers as Record<string, (p: unknown) => unknown>)['session.rewind'] = () => ({ mode: 'conversation', session: makeSession({ id: 's2', projectId: 'p1' }), previousSessionId: 's1', prompt: 'refactor the parser', filesRestored: 0 });
  return r;
};
const methods = (c: { method: string }[]) => c.map((x) => x.method).filter((m) => m === 'session.rewind' || m === 'session.send');

describe('IDX-1183 UX-31: edit and resend a prompt in place', () => {
  it('the pencil turns the bubble into a field with the text, and says what happens to the turns after it', async () => {
    const { user } = setup();
    const menus = screen.getAllByTestId('prompt-menu');
    expect(menus).toHaveLength(2);
    await user.click(menus[1]!);
    await user.click(screen.getByRole('menuitem', { name: EDIT_PROMPT.edit }));
    const field = screen.getByRole('textbox', { name: EDIT_PROMPT.label });
    expect(field).toHaveValue('refactor the parser');
    expect(field).toHaveFocus();
    expect(screen.getByText(EDIT_PROMPT.note)).toBeInTheDocument();
  });
  it('Enter resends the edited text in a new chat started from that message; the earlier chat is untouched', async () => {
    const { user, client } = setup();
    await user.click(screen.getAllByTestId('prompt-menu')[1]!);
    await user.click(screen.getByRole('menuitem', { name: EDIT_PROMPT.edit }));
    await user.clear(screen.getByRole('textbox', { name: EDIT_PROMPT.label }));
    await user.type(screen.getByRole('textbox', { name: EDIT_PROMPT.label }), 'refactor the parser and add tests{Enter}');
    await waitFor(() => expect(methods(client.calls)).toEqual(['session.rewind', 'session.send']));
    expect(client.calls.find((c) => c.method === 'session.rewind')?.params).toEqual({ sessionId: 's1', messageId: 'u2', mode: 'conversation' });
    expect(client.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ sessionId: 's2', text: 'refactor the parser and add tests' });
  });
  it('Esc cancels: the bubble is back, nothing is sent', async () => {
    const { user, client } = setup();
    await user.click(screen.getAllByTestId('prompt-menu')[1]!);
    await user.click(screen.getByRole('menuitem', { name: EDIT_PROMPT.edit }));
    await user.keyboard('x{Escape}');
    expect(screen.queryByRole('textbox', { name: EDIT_PROMPT.label })).toBeNull();
    expect(screen.getByText('refactor the parser')).toBeInTheDocument();
    expect(methods(client.calls)).toEqual([]);
  });
  it('there is no pencil while the chat is working', () => {
    setup('working');
    expect(screen.queryByRole('menuitem', { name: EDIT_PROMPT.edit })).toBeNull();
  });
});
