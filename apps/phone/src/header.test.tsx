import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Header } from './parts/ui';

describe('phone header (IDX-788 P7)', () => {
  it('does not reserve a back slot on a screen with nowhere to go back to', () => {
    const { container, rerender } = render(<Header title="Inbox" />);
    const bar = container.querySelector('.bar');
    expect(bar?.firstElementChild?.classList.contains('bar-spacer')).toBe(false);
    expect(container.querySelector('.bar-back')).toBeNull();
    rerender(<Header title="Chat" back />);
    expect(container.querySelector('.bar-back')).toBeTruthy();
  });
});
