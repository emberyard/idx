import { act, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ViewportState } from '../terminal/terminal-registry.js';
import type { TerminalRegistry } from '../terminal/terminal-registry.js';
import { TerminalRegistryProvider } from '../terminal/TerminalRegistryContext.js';
import { glyphFor } from '../sidebar/status';
import { isProjectBusy, isUnread, windowTitle } from '../store/selectors';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useMarkSeen } from '../app/useMarkSeen';
import { useAttentionFlash, useChatAttention, WaitingChip } from './TerminalAttention';

const registry = (view: ViewportState) => {
  const calls: string[] = [];
  const reg = { onViewport: (_id: string, cb: (v: ViewportState) => void) => { cb(view); return () => {}; }, scrollToBottom: () => { calls.push('bottom'); }, focus: () => { calls.push('focus'); } } as unknown as TerminalRegistry;
  return { reg, calls };
};

describe('ticket 416 terminal attention', () => {
  it('the chip shows only while the terminal is scrolled up, names what is asked, and jumps to the latest output', async () => {
    const down = registry({ atBottom: true, newOutput: false });
    const { container } = render(<TerminalRegistryProvider registry={down.reg}><WaitingChip terminalId="t1" kind="waiting" /></TerminalRegistryProvider>);
    expect(container).toBeEmptyDOMElement();
    const up = registry({ atBottom: false, newOutput: true });
    const r = renderWithIdx(<TerminalRegistryProvider registry={up.reg}><WaitingChip terminalId="t1" kind="waiting" /></TerminalRegistryProvider>);
    const chip = screen.getByTestId('terminal-waiting-chip');
    expect(chip).toHaveTextContent('Needs you');
    expect(chip.querySelector('[data-glyph=approval]')).not.toBeNull();
    await r.user.click(chip);
    expect(up.calls).toEqual(['bottom', 'focus']);
  });

  it('a finished reply says so, with the check shape', () => {
    const up = registry({ atBottom: false, newOutput: false });
    renderWithIdx(<TerminalRegistryProvider registry={up.reg}><WaitingChip terminalId="t1" kind="done" /></TerminalRegistryProvider>);
    expect(screen.getByTestId('terminal-waiting-chip')).toHaveTextContent('Claude finished');
    expect(screen.getByTestId('terminal-waiting-chip').querySelector('[data-glyph=done]')).not.toBeNull();
  });

  it('a chat is "waiting" while it needs you and "done" while its reply is unread; neither otherwise (ticket 636: the one attention state)', () => {
    const state = { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) }, attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission' })] };
    const Probe = () => <span data-testid="probe">{String(useChatAttention('s1'))}</span>;
    const { store } = renderWithIdx(<Probe />, { state });
    const result = { get current() { return screen.getByTestId('probe').textContent === 'null' ? null : screen.getByTestId('probe').textContent; } };
    expect(result.current).toBe('waiting');
    act(() => store.setState({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }) }, attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done' })] }));
    expect(result.current).toBe('done');
    act(() => store.setState({ attention: [] }));
    expect(result.current).toBeNull();
  });

  it('ticket 1159: a needs_you status with no request is still waiting (never calm); a finished reply never flashes the edge', () => {
    const Probe = () => <span data-testid="probe">{String(useChatAttention('s1'))}</span>;
    renderWithIdx(<Probe />, { state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) } } });
    expect(screen.getByTestId('probe').textContent).toBe('waiting');
    const { result } = renderHook(() => useAttentionFlash('done'));
    expect(result.current).toBeNull();
  });

  it('the edge flash lasts once, then clears', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ k }: { k: 'waiting' | 'done' | null }) => useAttentionFlash(k), { initialProps: { k: null as 'waiting' | 'done' | null } });
    expect(result.current).toBeNull();
    rerender({ k: 'waiting' });
    expect(result.current).toBe('waiting');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(result.current).toBeNull();
    vi.useRealTimers();
  });

  it('unread drives the check: a read finished chat is calm (idle), an unread one keeps the check; the project tab and window title follow', () => {
    expect(glyphFor('done', true).kind).toBe('done');
    expect(glyphFor('done', false).kind).toBe('idle');
    const s = {
      activeProjectId: 'p1', activeSessionByProject: {}, windowProjectIds: ['p1'],
      projects: { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'beta', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }), s2: makeSession({ id: 's2', projectId: 'p2', status: 'done' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done' }), makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission' })],
      permissions: {}, pendingArchive: {},
    };
    expect(isUnread(s, 's1')).toBe(true);
    expect(isProjectBusy(s as never, 'p1')).toBe('done');
    expect(isProjectBusy(s as never, 'p2')).toBe('needs_you');
    // IDX-577: the title counts what waits (p2's permission), the same as the sidebar rail, in any window; an unread finished reply is not waiting.
    expect(windowTitle(s as never, 'App')).toBe('(1) alpha');
    expect(windowTitle({ ...s, attention: [] } as never, 'App')).toBe('alpha');
  });

  it('a reply is marked seen after the delay only when the chat is in front and the window is focused', () => {
    vi.useFakeTimers();
    const state = {
      view: 'chat' as const, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
      projects: { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }), s2: makeSession({ id: 's2', projectId: 'p1', status: 'done' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done' }), makeAttention({ sessionId: 's2', projectId: 'p1', kind: 'done' })],
    };
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const Probe = () => { useMarkSeen(); return null; };
    const r = renderWithIdx(<Probe />, { state });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(r.store.getState().attention).toHaveLength(2); // window not focused: nothing is seen
    act(() => { window.dispatchEvent(new Event('focus')); });
    act(() => { vi.advanceTimersByTime(2000); });
    // Only the chat in front, and it is seen, not judged: the result stays to review (ticket 1918).
    expect(r.store.getState().attention.map((a) => [a.sessionId, a.seen === true])).toEqual([['s1', true], ['s2', false]]);
    focus.mockRestore();
    vi.useRealTimers();
  });
});
