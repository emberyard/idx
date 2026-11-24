import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DimmedChip } from './DimmedChip';

describe('DimmedChip', () => {
  it('the toolbar chip’s wrapper can shrink in a narrow row', () => {
    render(<DimmedChip toolbar label="Thinking effort: Not available" reason="This CLI has no effort control"><span>Effort</span></DimmedChip>);
    const button = screen.getByRole('button', { name: 'Thinking effort: Not available' });
    expect(button.parentElement).toHaveClass('min-w-0');
  });
});
