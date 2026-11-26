import { act, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { SHORTCUTS, SHORTCUT_GUIDE, keysFor } from '#config';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useIdx } from '../store/context';
import { HistoryButtons } from './HistoryButtons';
import { useSwipeHistory } from './useHistoryNav';

const ready = { status: 'ready', error: null } as const;
const base = () => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'], view: 'chat' as const,
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  sessions: { a: makeSession({ id: 'a', projectId: 'p1' }), b: makeSession({ id: 'b', projectId: 'p1' }) },
  activeSessionByProject: { p1: 'b' as string | null },
  sessionsLoad: { p1: ready }, messagesLoad: { a: ready, b: ready },
  chatHistory: { places: [{ projectId: 'p1', sessionId: 'a' }, { projectId: 'p1', sessionId: 'b' }], index: 1 },
  boot: ready,
});

function Probe() {
  useGlobalShortcuts();
  const area = useRef<HTMLDivElement>(null);
  useSwipeHistory(area);
  return (
    <div>
      <HistoryButtons />
      <input aria-label="Message box" />
      <div data-close-pane="panel" tabIndex={0} data-testid="browser-chrome" />
      <div ref={area} data-testid="chat-area"><div data-testid="line">text</div></div>
    </div>
  );
}
const active = (store: ReturnType<typeof renderWithIdx>['store']) => store.getState().activeSessionByProject.p1;

describe('IDX-697: Back / Forward keys, buttons and swipe', () => {
  it('⌘[ goes Back and ⌘] Forward; the keys are in the shortcut table and the guide', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    fireEvent.keyDown(window, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(active(store)).toBe('a');
    fireEvent.keyDown(window, { key: ']', code: 'BracketRight', metaKey: true });
    expect(active(store)).toBe('b');
    expect(SHORTCUTS.filter((s) => s.id.startsWith('history.')).map((s) => s.keys[0])).toEqual(['mod+[', 'mod+]']);
    expect(SHORTCUT_GUIDE['history.back'].group).toBe('project');
    expect(keysFor('history.back')).toMatch(/\[/);
  });
  it('the project-tab keys (⌘⇧[ / ⌘⇧]) are not taken by it', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    fireEvent.keyDown(window, { key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true });
    expect(active(store)).toBe('b');
  });
  it('typing in the message box: Back keeps the caret in the message box (it asks for focus again)', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    screen.getByLabelText('Message box').focus();
    const before = store.getState().composerFocus;
    fireEvent.keyDown(window, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(active(store)).toBe('a');
    expect(store.getState().composerFocus).toBe(before + 1);
  });
  it('not typing: nothing asks for focus', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    fireEvent.keyDown(window, { key: '[', code: 'BracketLeft', metaKey: true });
    expect(store.getState().composerFocus).toBe(0);
  });
  it('with the Browser panel in focus the keys stay the Browser\'s own Back / Forward', () => {
    const { store } = renderWithIdx(<Probe />, { state: { ...base(), rightPanel: { open: true, tab: 'browser' } } });
    screen.getByTestId('browser-chrome').focus();
    fireEvent.keyDown(window, { key: '[', code: 'BracketLeft', metaKey: true });
    fireEvent.keyDown(window, { key: ']', code: 'BracketRight', metaKey: true });
    expect(pm().browser.back).toHaveBeenCalledWith('p1');
    expect(pm().browser.forward).toHaveBeenCalledWith('p1');
    expect(active(store)).toBe('b');
  });
  it('the buttons: dimmed at the ends, tooltip names the key, a press goes and keeps focus where it was', async () => {
    const { store, user } = renderWithIdx(<Probe />, { state: base() });
    const back = screen.getByRole('button', { name: 'Back to the previous chat' });
    const fwd = screen.getByRole('button', { name: 'Forward to the next chat' });
    expect(back).toHaveAttribute('aria-disabled', 'false');
    expect(fwd).toHaveAttribute('aria-disabled', 'true');
    screen.getByLabelText('Message box').focus();
    await user.click(back);
    expect(active(store)).toBe('a');
    expect(document.activeElement).toBe(screen.getByLabelText('Message box'));
    expect(back).toHaveAttribute('aria-disabled', 'true');
    expect(fwd).toHaveAttribute('aria-disabled', 'false');
    await user.click(back);
    expect(active(store)).toBe('a');
    await user.hover(fwd);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/⌘\]/);
  });
  it('a two-finger swipe right goes Back, left goes Forward; once per gesture', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    const area = screen.getByTestId('chat-area');
    for (let i = 0; i < 12; i++) fireEvent.wheel(area, { deltaX: -30, deltaY: 1 });
    expect(active(store)).toBe('a');
    expect(store.getState().chatHistory.index).toBe(0);
  });
  it('IDX-1499: one swipe goes Forward once even though the chat that comes up mounts a new chat area mid-gesture', () => {
    // The app keys each chat column by its chat (ChatColumns ErrorBoundary key), so the chat area is a new element after the step.
    function Area() {
      const area = useRef<HTMLDivElement>(null);
      useSwipeHistory(area);
      return <div ref={area} data-testid="chat-area">text</div>;
    }
    function Keyed() {
      const id = useIdx((s) => s.activeSessionByProject.p1);
      return <Area key={id ?? 'none'} />;
    }
    const state = {
      ...base(),
      sessions: { ...base().sessions, c: makeSession({ id: 'c', projectId: 'p1' }) },
      activeSessionByProject: { p1: 'a' as string | null },
      messagesLoad: { a: ready, b: ready, c: ready },
      chatHistory: { places: [{ projectId: 'p1', sessionId: 'a' }, { projectId: 'p1', sessionId: 'b' }, { projectId: 'p1', sessionId: 'c' }], index: 0 },
    };
    const { store } = renderWithIdx(<Keyed />, { state });
    // One gesture: 12 events, 30 px each, no pause. Forward fires on the 5th; the other 7 arrive at the chat that came up.
    for (let i = 0; i < 12; i++) act(() => { fireEvent.wheel(screen.getByTestId('chat-area'), { deltaX: 30, deltaY: 1 }); });
    expect(active(store)).toBe('b');
    expect(store.getState().chatHistory.index).toBe(1);
  });
  it('a vertical scroll, a pinch (⌃) and a sideways scroll of a wide block do not navigate', () => {
    const { store } = renderWithIdx(<Probe />, { state: base() });
    const area = screen.getByTestId('chat-area');
    for (let i = 0; i < 30; i++) fireEvent.wheel(area, { deltaX: -3, deltaY: 40 });
    for (let i = 0; i < 12; i++) fireEvent.wheel(area, { deltaX: -30, deltaY: 0, ctrlKey: true });
    expect(active(store)).toBe('b');
    const line = screen.getByTestId('line');
    Object.defineProperty(line, 'scrollWidth', { value: 900 });
    Object.defineProperty(line, 'clientWidth', { value: 300 });
    line.style.overflowX = 'auto';
    line.scrollLeft = 200;
    act(() => { for (let i = 0; i < 12; i++) fireEvent.wheel(line, { deltaX: -30, deltaY: 0 }); });
    expect(active(store)).toBe('b');
  });
});
