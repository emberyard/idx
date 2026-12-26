import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { makePermission, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { ApprovalCard } from './ApprovalCard';
import { PendingAllowWatch, resetAllowWatch } from './PendingAllowWatch';
import { resetPending } from './pending';
import { PRESSED_ALLOW } from './pressedCopy';
import type { Permission } from '../host/rpc';

/**
 * IDX-1183: after a press, Undo stays reachable from the toast, and the press is dropped only for that request.
 * Driven by clicks, store updates and beforeunload, with fake timers.
 */
const LOW: Permission = makePermission({ id: 'low', sessionId: 's1', tool: 'Bash', input: { command: 'ls' }, risk: { level: 'safe', reason: 'reads' } });
const OTHER: Permission = makePermission({ id: 'other', sessionId: 's1', tool: 'Bash', input: { command: 'pwd' }, risk: { level: 'safe', reason: 'reads' } });
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { permissionId: string }).permissionId);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

const world = (permissions: Permission[] = [LOW, OTHER]) => ({
  connection: 'open' as const,
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  permissions: { s1: permissions },
  liveKnown: false,
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { resetAllowWatch(); resetPending(); vi.useRealTimers(); });

const ui = (p: Permission = LOW) => <><PendingAllowWatch /><ToastViewport /><ApprovalCard permission={p} variant="full" active /></>;

describe('IDX-1183 pressed Allow toast and the reasons it is dropped', () => {
  it('Undo and Allow now stay on a toast that does not take focus; Undo sends nothing', () => {
    const { client } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    const region = document.querySelector('[data-toast-region="top"]')!;
    expect(region).toHaveTextContent('Allowing in 5 s');
    expect(region).toHaveTextContent('ls');
    expect(document.activeElement?.closest('[data-toast-region]')).toBeNull();
    fireEvent.click(within(region as HTMLElement).getByRole('button', { name: APPROVAL_FLOW.copy.undo }));
    expect(screen.getByTestId('approval-allow')).toBeInTheDocument();
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual([]);
  });

  it('Allow now on the toast sends once', () => {
    const { client } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    const region = document.querySelector('[data-toast-region="top"]') as HTMLElement;
    fireEvent.click(within(region).getByRole('button', { name: APPROVAL_FLOW.copy.sendNow }));
    expect(answers(client.calls)).toEqual(['low']);
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual(['low']);
  });

  it('a stopped chat drops only the pressed Allow and says why', () => {
    const { client, store } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    act(() => { store.setState({ liveKnown: true, live: {} }); });
    expect(screen.getByTestId('approval-note')).toHaveTextContent(PRESSED_ALLOW.stopped);
    expect(screen.getByTestId('approval-allow')).toBeInTheDocument();
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual([]);
  });

  it('archiving the chat drops it', () => {
    const { client, store } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, archived: true } } })); });
    expect(screen.getByTestId('approval-note')).toHaveTextContent(PRESSED_ALLOW.archived);
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual([]);
  });

  it('the host connection dropping cancels it', () => {
    const { client, store } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    act(() => { store.setState({ connection: 'closed' }); });
    expect(screen.getByTestId('approval-note')).toHaveTextContent(PRESSED_ALLOW.disconnected);
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual([]);
  });

  it('the request leaving the list cancels it; a different request is untouched', () => {
    const { client, store } = renderWithIdx(
      <><PendingAllowWatch /><ToastViewport /><ApprovalCard permission={LOW} variant="full" active /><ApprovalCard permission={OTHER} variant="full" active /></>,
      { state: world() },
    );
    fireEvent.click(screen.getAllByTestId('approval-allow')[0]!, { detail: 1 });
    fireEvent.click(screen.getAllByTestId('approval-allow')[0]!, { detail: 1 });
    act(() => { store.setState({ permissions: { s1: [OTHER] } }); });
    expect(screen.getByTestId('approval-note')).toHaveTextContent(PRESSED_ALLOW.gone);
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toEqual(['other']);
  });

  it('quitting the app sends nothing', () => {
    const { client } = renderWithIdx(ui(), { state: world() });
    fireEvent.click(screen.getByTestId('approval-allow'), { detail: 1 });
    act(() => { window.dispatchEvent(new Event('beforeunload')); });
    expect(screen.getByTestId('approval-note')).toHaveTextContent(PRESSED_ALLOW.quitting);
    wait(APPROVAL_FLOW.undoMs * 2);
    expect(answers(client.calls)).toEqual([]);
  });
});
