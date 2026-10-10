import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const state = (status: 'idle' | 'working', extra = {}) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
// The model picker loads the live session's catalogue (session.models); these tests are about turn control.
const methods = (calls: { method: string }[]) => calls.map((c) => c.method).filter((m) => m !== 'session.models');

describe('Composer', () => {
  it('sends on Enter, newline on Shift+Enter, and clears', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'line1{Shift>}{Enter}{/Shift}line2{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'line1\nline2', attachments: [] } });
    expect(box).toHaveValue('');
  });
  it('queues while working and shows the queued chip', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.getByText(/to queue/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'later{Enter}');
    expect(store.getState().queued.s1?.[0]?.text).toBe('later');
    expect(screen.getByText('later')).toBeInTheDocument();
  });
  it('redirects with ⌘Enter while working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'stop{Meta>}{Enter}{/Meta}');
    expect(methods(client.calls)).toEqual(['session.interrupt', 'session.send']);
  });
  it('Stop button interrupts when empty and working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual(['session.interrupt']);
  });
  it('recalls the previous prompt with ↑', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt');
  });
  it('is disabled while a permission is pending', () => {
    renderWithIdx(<Composer />, { state: state('working', { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('placeholder', 'Answer the request above to continue');
  });
  it('the composer slab shows a focus ring while the message box has focus', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByRole('form', { name: 'Composer' }).className).toContain('focus-within:ring-ring');
  });
});
