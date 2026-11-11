import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { INTERRUPT } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';
import { useStopConfirm } from './stopState';
import { resetEscRepeat } from './useRequestStop';

const toolMsg = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] });
const prompt = (ts: number) => makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts, parts: [textPart('do the long thing')] });
const queuedMsg = (id: string, text: string) => makeMessage({ id, sessionId: 's1', role: 'user', queued: true, parts: [textPart(text)] });
const running = (messages: ReturnType<typeof makeMessage>[], kind: 'claude' | 'gemini' = 'claude') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind }) }, messages: { s1: messages },
});
const calls = (c: { method: string }[]) => c.map((x) => x.method).filter((m) => m !== 'session.models' && m !== 'account.models' && m !== 'prompt.history');
const choice = (c: string) => screen.getByTestId('stop-confirm').querySelector(`[data-choice="${c}"]`) as HTMLButtonElement;
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;

function Shell() { useGlobalShortcuts(); return <Composer />; }

afterEach(() => { resetEscRepeat(); act(() => { useStopConfirm.getState().close(); usePrefs.getState().update({ stopWithSingleEsc: false }); }); });

describe('IDX-221: Esc asks before it stops a running turn', () => {
  for (const kind of ['claude', 'gemini'] as const) {
    it(`${kind}: Esc opens the confirm with the primary button focused; Enter stops; focus and the draft come back`, async () => {
      const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg], kind) });
      await user.type(box(), 'half a sent');
      box().setSelectionRange(4, 4);
      expect(box()).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(calls(client.calls)).toEqual([]); // nothing stopped yet
      const confirm = screen.getByTestId('stop-confirm');
      expect(confirm).toHaveTextContent(INTERRUPT.copy.title);
      expect(choice('stop')).toHaveFocus();
      expect(box()).toHaveValue('half a sent');
      await user.keyboard('{Enter}');
      expect(calls(client.calls)).toEqual(['session.takeQueued']);
      expect(screen.queryByTestId('stop-confirm')).toBeNull();
      expect(box()).toHaveFocus();
      expect(box()).toHaveValue('half a sent');
      expect([box().selectionStart, box().selectionEnd]).toEqual([4, 4]);
    });
  }
  it('Esc again is Keep going: nothing stops, focus returns to the composer, a second Esc by mistake is safe', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(box()).toHaveFocus();
    expect(calls(client.calls)).toEqual([]);
  });
  it('a typed key dismisses it as Keep going and the box has the keyboard', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(choice('stop')).toHaveFocus();
    fireEvent.keyDown(choice('stop'), { key: 'x' });
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(box()).toHaveFocus();
    expect(calls(client.calls)).toEqual([]);
  });
  it('IDX-665: a just-started turn asks too (Esc never stops on its own); only the single-Esc setting stops at once', async () => {
    const { user, client, unmount } = renderWithIdx(<Composer />, { state: running([prompt(Date.now())]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(calls(client.calls)).toEqual([]);
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
    unmount();
    act(() => { useStopConfirm.getState().close(); usePrefs.getState().update({ stopWithSingleEsc: true }); });
    const again = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await again.user.click(box());
    await again.user.keyboard('{Escape}');
    expect(calls(again.client.calls)).toEqual(['session.takeQueued']);
  });
  for (const kind of ['claude', 'gemini'] as const) {
    it(`IDX-1183 (UX-30) ${kind}: Esc never sends the queue and never cuts the turn; it only asks, like Esc with nothing queued`, async () => {
      const q = [queuedMsg('q1', 'first'), queuedMsg('q2', 'second'), queuedMsg('q3', 'third')];
      const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg, ...q], kind) });
      client.handlers['session.takeQueued'] = () => ({ count: 3, returned: [] });
      await user.click(box());
      await user.keyboard('{Escape}');
      expect(calls(client.calls)).toEqual([]); // nothing was sent, nothing was taken back, the turn runs on
      expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('stop-confirm')).toBeNull(); // Esc again is Keep going
      expect(calls(client.calls)).toEqual([]);
    });
  }
  it('IDX-665: triple Esc with nothing queued never stops (ask, keep going, ask)', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await user.click(box());
    await user.keyboard('{Escape}{Escape}{Escape}');
    expect(calls(client.calls)).toEqual([]);
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
  });
  it('IDX-665: sending a message while one is queued never asks anything', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg, queuedMsg('q1', 'first')]) });
    await user.click(box());
    await user.type(box(), 'second{Enter}');
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(calls(client.calls)).toEqual(['session.send']);
  });
  it('IDX-665: Stop with messages queued asks; Enter stops for real and they come back into the box', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg, queuedMsg('q1', 'then do this')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 1, returned: [{ text: 'then do this', images: [] }] });
    await user.click(box());
    await user.type(box(), 'typed');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls(client.calls)).toEqual([]);
    expect(screen.getByTestId('stop-confirm')).toHaveTextContent(INTERRUPT.copy.titleQueued(1));
    expect(choice('stop')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(calls(client.calls)).toEqual(['session.takeQueued']);
    expect(client.calls.find((c) => c.method === 'session.takeQueued')?.params).toEqual({ sessionId: 's1', then: 'stop' });
    expect(box()).toHaveFocus();
    expect(box()).toHaveValue('then do this\ntyped');
  });
  it('a dialog or popover that is open keeps Esc: nothing opens, nothing stops', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await user.click(box());
    const { useOverlayStore } = await import('../ui/overlay');
    act(() => useOverlayStore.getState().push());
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(calls(client.calls)).toEqual([]);
    act(() => useOverlayStore.getState().pop());
  });
  it('Esc outside any text field (focus on the page) opens the same confirm in the chat in front; the Stop button asks too (IDX-665)', async () => {
    const { user, client } = renderWithIdx(<Shell />, { state: running([prompt(1), toolMsg]) });
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
    expect(choice('stop')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(box()).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls(client.calls)).toEqual([]);
    expect(choice('stop')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(calls(client.calls)).toEqual(['session.takeQueued']);
  });
  it('the turn ending by itself while the confirm is open closes it and keeps the keyboard in the composer', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: running([prompt(1), toolMsg]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    act(() => store.setState((s) => ({ sessions: { s1: { ...s.sessions.s1!, status: 'done' } } })));
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(box()).toHaveFocus();
  });
  it('chat columns: the confirm belongs to the chat that is running, the other column is untouched', async () => {
    const { ChatScopeProvider } = await import('../store/chatScope');
    const st = running([prompt(1), toolMsg]);
    const two = { ...st, sessions: { ...st.sessions, s2: makeSession({ id: 's2', projectId: 'p1', status: 'idle' }) }, messages: { ...st.messages, s2: [] } };
    const { user } = renderWithIdx(
      <>
        <ChatScopeProvider value={{ sessionId: 's1', focused: true, column: 0, columns: 2, rail: false }}><Composer /></ChatScopeProvider>
        <ChatScopeProvider value={{ sessionId: 's2', focused: false, column: 1, columns: 2, rail: false }}><Composer /></ChatScopeProvider>
      </>,
      { state: two },
    );
    const boxes = screen.getAllByRole('textbox', { name: 'Message' });
    await user.click(boxes[0]!);
    await user.keyboard('{Escape}');
    expect(screen.getAllByTestId('stop-confirm')).toHaveLength(1);
    await user.keyboard('{Escape}');
    expect(boxes[0]).toHaveFocus();
  });
});
