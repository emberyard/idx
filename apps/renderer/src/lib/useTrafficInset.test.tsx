import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getPreloadMock } from '../test/preloadMock';
import { size } from '@idx/tokens';
import { TRAFFIC_LIGHTS, trafficGeometry } from '@idx/protocol/config-desktop';
import { TrafficInset } from './useTrafficInset';

const inset = (c: HTMLElement) => c.querySelector('[data-traffic-inset]');

describe('header offset for the window buttons (IDX-1259): driven by the app, never by window size', () => {
  it('shows the offset while main says the buttons are there', async () => {
    vi.mocked(getPreloadMock().windowButtons.current).mockResolvedValue(true);
    const { container } = render(<TrafficInset />);
    await waitFor(() => expect(inset(container)).not.toBeNull());
  });
  it('drops it in native full screen and brings it back on leaving, on the change event', async () => {
    const mock = getPreloadMock();
    let push: (v: boolean) => void = () => {};
    vi.mocked(mock.windowButtons.current).mockResolvedValue(true);
    vi.mocked(mock.windowButtons.onChange).mockImplementation((cb: (v: boolean) => void) => { push = cb; return () => {}; });
    const { container } = render(<TrafficInset />);
    await waitFor(() => expect(inset(container)).not.toBeNull());
    act(() => push(false));
    expect(inset(container)).toBeNull();
    act(() => push(true));
    expect(inset(container)).not.toBeNull();
  });
  it('a window as big as the screen keeps the offset: size is not the signal', async () => {
    Object.defineProperty(window.screen, 'width', { configurable: true, value: window.innerWidth });
    Object.defineProperty(window.screen, 'height', { configurable: true, value: window.innerHeight });
    vi.mocked(getPreloadMock().windowButtons.current).mockResolvedValue(true);
    const { container } = render(<TrafficInset />);
    await waitFor(() => expect(inset(container)).not.toBeNull());
  });
  it('no buttons reported (another platform, or no app): no offset', async () => {
    vi.mocked(getPreloadMock().windowButtons.current).mockResolvedValue(false);
    const { container } = render(<TrafficInset />);
    await act(async () => { await Promise.resolve(); });
    expect(inset(container)).toBeNull();
  });
  it('the reserved width follows the page zoom (ticket 1576): buttons plus the gap in points at every Display size', async () => {
    vi.mocked(getPreloadMock().windowButtons.current).mockResolvedValue(true);
    for (const z of [0.9, 1, 1.15, 1.3, 1.5]) {
      document.documentElement.style.setProperty('--idx-zoom', String(z));
      const { container, unmount } = render(<TrafficInset />);
      await waitFor(() => expect(inset(container)).not.toBeNull());
      expect((inset(container) as HTMLElement).style.width).toBe(`${trafficGeometry(z).insetCss}px`);
      unmount();
    }
    document.documentElement.style.removeProperty('--idx-zoom');
  });
  it('the header row the buttons are centred on is the chat-header token', () => {
    expect(Number.parseInt(size['chat-header'], 10)).toBe(TRAFFIC_LIGHTS.rowCssPx);
    expect(Number.parseInt(size.spacing, 10) * 2).toBe(TRAFFIC_LIGHTS.rowTopCssPx); // --sheet-gap
  });
});
