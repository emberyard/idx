import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { COMPOSER } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { classifyPaste, composeMessage, fenceFor } from './paste';
import { Composer } from './Composer';

/** IDX-1196: one turn of the message box — a double submit, an IME composition, and a huge paste. */

const state = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  messages: { s1: [] as ReturnType<typeof makeMessage>[] },
};
const sends = (calls: { method: string }[]) => calls.filter((c) => c.method === 'session.send');
const textPaste = (text: string) => ({ clipboardData: { files: [] as File[], types: ['text/plain'], getData: (t: string) => (t === 'text/plain' ? text : '') } });

describe('composer send edges', () => {
  it('two submits in one turn send the text once', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'once only');
    const form = box.closest('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(sends(client.calls)).toHaveLength(1);
    expect((sends(client.calls)[0] as { params: { text: string } } | undefined)?.params.text).toBe('once only');
  });

  it('Enter during IME composition does not send, and Enter after it does', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'hello');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(sends(client.calls)).toHaveLength(0);
    expect(box).toHaveValue('hello');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: false });
    await act(async () => { await Promise.resolve(); });
    expect(sends(client.calls)).toHaveLength(1);
  });

  it('Ctrl+Enter during IME does not send a queued message', async () => {
    const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('later')] });
    const running = {
      ...state,
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
      messages: { s1: [queued] },
    };
    const { client } = renderWithIdx(<Composer />, { state: running });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(client.calls.filter((c) => c.method === 'session.takeQueued')).toHaveLength(0);
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, isComposing: false });
    await act(async () => { await Promise.resolve(); });
    expect(client.calls.filter((c) => c.method === 'session.takeQueued').map((c) => c.params)).toEqual([{ sessionId: 's1', then: 'redirect' }]);
  });

  it('a huge paste stays one chip and is sent in full, fences and all', async () => {
    const huge = `${'`'.repeat(5)}\n${'y'.repeat(COMPOSER.pasteInlineMaxChars)}`;
    expect(huge.length).toBeGreaterThan(COMPOSER.pasteInlineMaxChars);
    expect(classifyPaste(huge)).toEqual({ kind: 'text' });
    expect(fenceFor(huge).length).toBe(6);
    const million = 'z'.repeat(1_000_000);
    expect(classifyPaste(million)).toEqual({ kind: 'text' });
    expect(composeMessage('', [{ text: million }])).toContain(million);

    const { user, client } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(fireEvent.paste(box, textPaste(huge))).toBe(false);
    expect(box).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const sent = (client.calls.find((c) => c.method === 'session.send')?.params as { text: string }).text;
    expect(sent).toContain(huge);
    expect(sent).toContain('``````');
  });
});
