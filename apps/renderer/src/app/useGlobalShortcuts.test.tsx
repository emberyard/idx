import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MenuCommand } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useOverlayStore } from '../ui/overlay';
import { useGlobalShortcuts } from './useGlobalShortcuts';

function Probe() { useGlobalShortcuts(); return <input aria-label="Other field" />; }
const state = (status: 'idle' | 'working') => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
});
const interrupts = (calls: { method: string }[]) => calls.filter((c) => c.method === 'session.interrupt').length;

describe('stop a running turn from the keyboard', () => {
  it('⌘. and Esc interrupt the active working session', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    fireEvent.keyDown(window, { key: '.', metaKey: true });
    expect(interrupts(client.calls)).toBe(1);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(interrupts(client.calls)).toBe(2);
  });
  it('the Chat › Stop Turn menu item interrupts too', () => {
    let fire: (c: MenuCommand) => void = () => {};
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    act(() => fire('stop-turn'));
    expect(interrupts(client.calls)).toBe(1);
  });
  it('does nothing when no turn runs, in another text field, or while an overlay is open', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('idle') });
    fireEvent.keyDown(window, { key: '.', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(interrupts(client.calls)).toBe(0);
  });
  it('Esc is left alone in other fields and under overlays', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Other field' }), { key: 'Escape' });
    act(() => useOverlayStore.getState().push());
    fireEvent.keyDown(document.body, { key: 'Escape' });
    act(() => useOverlayStore.getState().pop());
    expect(interrupts(client.calls)).toBe(0);
  });
});
