import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrafficInset } from './useTrafficInset';

const size = (w: number, h: number, sw: number, sh: number): void => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
  Object.defineProperty(window.screen, 'width', { configurable: true, value: sw });
  Object.defineProperty(window.screen, 'height', { configurable: true, value: sh });
};
afterEach(() => vi.restoreAllMocks());

describe('header offset for the window buttons (IDX-1259)', () => {
  it('a Mac window leaves room for the window buttons', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    size(1440, 860, 1512, 982);
    expect(render(<TrafficInset />).container.querySelector('[data-traffic-inset]')).not.toBeNull();
  });
  it('full screen has no window buttons: no offset', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    size(1512, 982, 1512, 982);
    expect(render(<TrafficInset />).container.querySelector('[data-traffic-inset]')).toBeNull();
  });
  it('a platform without those buttons has no offset', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    size(1440, 860, 1512, 982);
    expect(render(<TrafficInset />).container.querySelector('[data-traffic-inset]')).toBeNull();
  });
});
