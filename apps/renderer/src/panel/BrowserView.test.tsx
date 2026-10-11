import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen } from '@testing-library/react';
import { renderWithIdx } from '../test/render';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../host/preload';
import { useOverlayStore } from '../ui';
import { BrowserView, normalizeUrl } from './BrowserView';

describe('BrowserView', () => {
  it('normalizes addresses without inventing a search engine', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeUrl('https://x.dev')).toBe('https://x.dev');
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a');
  });
  it('mounts the native view, hides under overlays and on unmount', () => {
    const { unmount } = renderWithIdx(<BrowserView projectId="p1" />);
    expect(pm().browser.show).toHaveBeenCalledWith('p1', { x: 0, y: 0, width: 0, height: 0 });
    act(() => useOverlayStore.getState().push());
    expect(pm().browser.hide).toHaveBeenCalledWith('p1');
    act(() => useOverlayStore.getState().pop());
    unmount();
    expect(pm().browser.hide).toHaveBeenCalledTimes(2);
  });
  it('shows empty state, then tabs from host state; navigates on Enter', async () => {
    let push: (s: BrowserState) => void = () => {};
    vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
    renderWithIdx(<BrowserView projectId="p1" />);
    expect(screen.getByRole('status')).toHaveTextContent('No page open');
    act(() => push({ tabs: [{ id: 't1', url: 'http://localhost:3000', title: 'Dev', active: true }], canGoBack: false, canGoForward: false, loading: false }));
    expect(screen.getByRole('tab', { name: 'Dev' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    const addr = screen.getByRole('textbox', { name: 'Address' });
    await userEvent.clear(addr);
    await userEvent.type(addr, 'localhost:5173{Enter}');
    expect(pm().browser.navigate).toHaveBeenCalledWith('p1', 'http://localhost:5173');
    await userEvent.click(screen.getByRole('button', { name: 'Open in default browser' }));
    expect(pm().openExternal).toHaveBeenCalledWith('http://localhost:3000');
  });
});

it('with no page, the empty state is centred over a full-height body (no lighter block stopping partway)', () => {
  renderWithIdx(<BrowserView projectId="p1" />);
  const body = screen.getByTestId('browser-body');
  expect(body).toHaveClass('flex-1');
  expect(body).toContainElement(screen.getByTestId('native-view-host'));
  expect(body).toContainElement(screen.getByText('No page open'));
  expect(screen.getByText('No page open').closest('.absolute')).toHaveClass('inset-0');
});
