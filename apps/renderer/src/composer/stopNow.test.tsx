import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { usePrefs } from '../theme/prefs';
import { useOverlayStore } from '../ui/overlay';
import { Composer } from './Composer';
import { useToasts } from '../ui/Toast';
import { INTERRUPT } from '#config';

// IDX-1183 (UX-29, UX-30): Esc only closes things; Stop stops at once. Real key events, no internals.
const tool = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] });
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('do the long thing')] });
const queued = (id: string, text: string) => makeMessage({ id, sessionId: 's1', role: 'user', queued: true, parts: [textPart(text)] });
const running = (messages: ReturnType<typeof makeMessage>[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind: 'claude' as const }) }, messages: { s1: messages },
});
const takes = (c: { method: string; params?: unknown }[]) => c.filter((x) => x.method === 'session.takeQueued');
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
function Shell() { useGlobalShortcuts(); return <Composer />; }

afterEach(() => { act(() => usePrefs.getState().update({ stopWithSingleEsc: false })); });

describe('Esc only closes things', () => {
  it('Esc on a running turn stops nothing and asks nothing (default), but says what to press (IDX-1550)', async () => {
    act(() => useToasts.setState({ items: [] }));
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(box());
    await user.keyboard('{Escape}{Escape}{Escape}');
    expect(takes(client.calls)).toHaveLength(0);
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    const hints = useToasts.getState().items.filter((i) => i.title === INTERRUPT.copy.escNoStop);
    expect(hints).toHaveLength(1);
    act(() => hints[0]!.action!.onClick());
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'stop' });
  });
  it('the single-Esc setting shows no hint: it stops', async () => {
    act(() => useToasts.setState({ items: [] }));
    act(() => usePrefs.getState().update({ stopWithSingleEsc: true }));
    const { user } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(useToasts.getState().items.filter((i) => i.title === INTERRUPT.copy.escNoStop)).toHaveLength(0);
  });
  it('Esc while a layer is open shows no hint', async () => {
    act(() => useToasts.setState({ items: [] }));
    const { user } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(box());
    act(() => useOverlayStore.getState().push());
    await user.keyboard('{Escape}');
    act(() => useOverlayStore.getState().pop());
    expect(useToasts.getState().items).toHaveLength(0);
  });
  it('Esc with no layer open sends every queued message together and does not stop', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool, queued('q1', 'first'), queued('q2', 'second')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 2, returned: [] });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)).toHaveLength(1);
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'redirect' });
  });
  it('Esc while a layer is open does not send the queue; the next Esc, with the layer gone, does', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool, queued('q1', 'first')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 1, returned: [] });
    await user.click(box());
    act(() => useOverlayStore.getState().push());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)).toHaveLength(0);
    act(() => useOverlayStore.getState().pop());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'redirect' });
  });
  it('the single-Esc setting stops at once when nothing is queued and no layer is open', async () => {
    act(() => usePrefs.getState().update({ stopWithSingleEsc: true }));
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)).toHaveLength(1);
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'stop' });
  });
  it('the single-Esc setting still sends the queue and does not stop when messages are queued', async () => {
    act(() => usePrefs.getState().update({ stopWithSingleEsc: true }));
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool, queued('q1', 'first')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 1, returned: [] });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)).toHaveLength(1);
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'redirect' });
  });
  it('the single-Esc setting leaves Esc to an open layer', async () => {
    act(() => usePrefs.getState().update({ stopWithSingleEsc: true }));
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(box());
    act(() => useOverlayStore.getState().push());
    await user.keyboard('{Escape}');
    expect(takes(client.calls)).toHaveLength(0);
    act(() => useOverlayStore.getState().pop());
  });
  it('Esc on the page (focus outside the box) stops nothing by default', async () => {
    const { client } = renderWithIdx(<Shell />, { state: running([prompt, tool]) });
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(takes(client.calls)).toHaveLength(0);
  });
  it('Esc on the page with a queue and no layer sends the queue', async () => {
    const { client } = renderWithIdx(<Shell />, { state: running([prompt, tool, queued('q1', 'first')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 1, returned: [] });
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'redirect' });
  });
});

describe('Stop and send-queued have their own controls', () => {
  it('the Stop button stops at once: one click, no dialog', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool]) });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(takes(client.calls)).toHaveLength(1);
    expect(screen.queryByRole('group', { name: /Stop this turn/ })).toBeNull();
  });
  it('Ctrl+Enter with an empty box sends the queued messages now', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: running([prompt, tool, queued('q1', 'first')]) });
    client.handlers['session.takeQueued'] = () => ({ count: 1, returned: [] });
    await user.click(box());
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(takes(client.calls)[0]?.params).toEqual({ sessionId: 's1', then: 'redirect' });
  });
});
