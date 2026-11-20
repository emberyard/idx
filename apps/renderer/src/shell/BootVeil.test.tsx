import { RENDERER } from '#config';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BootVeil } from './BootSkeleton';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('ticket 1259: the veil leaves when its fade ends', () => {
  const { container } = render(<BootVeil />);
  const veil = container.querySelector('[data-boot-veil]')!;
  expect(veil).not.toBeNull();
  // jsdom has no AnimationEvent, so React listens for the prefixed name there; fire both.
  act(() => { fireEvent.animationEnd(veil); veil.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true })); });
  expect(container.querySelector('[data-boot-veil]')).toBeNull();
});

it('ticket 1259: the veil leaves on its own when no animation ever ends', () => {
  const { container } = render(<BootVeil />);
  act(() => { vi.advanceTimersByTime(RENDERER.bootVeilMaxMs - 1); });
  expect(container.querySelector('[data-boot-veil]')).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(container.querySelector('[data-boot-veil]')).toBeNull();
});
