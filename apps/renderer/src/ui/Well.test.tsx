import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Well } from './Well';

describe('ticket 1803: the one Well', () => {
  it('is radius lg, the well fill and hairline, padding 12', () => {
    render(<Well as="pre" data-testid="w">x</Well>);
    const w = screen.getByTestId('w');
    expect(w.tagName).toBe('PRE');
    expect(w).toHaveAttribute('data-kit', 'well');
    for (const c of ['rounded-lg', 'border-well-border', 'bg-well', 'p-3']) expect(w).toHaveClass(c);
  });
  it('flush has no padding of its own; a caller colour wins', () => {
    render(<Well flush className="text-error-foreground" data-testid="w">x</Well>);
    const w = screen.getByTestId('w');
    expect(w).not.toHaveClass('p-3');
    expect(w).toHaveClass('text-error-foreground');
    expect(w).not.toHaveClass('text-well-foreground');
  });
});
