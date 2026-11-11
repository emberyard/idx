import { render, screen } from '@testing-library/react';
import { CircleCheck } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState page variant (ticket 1183)', () => {
  it('the large size is the page look scaled for a whole screen: a bigger disc and a section title', () => {
    const { container } = render(<EmptyState variant="page" size="large" icon={CircleCheck} title="Nothing needs you" description="Chats that need you show up here." />);
    expect(screen.getByRole('status')).toHaveAttribute('data-empty-page');
    expect(container.querySelector('.section-title')).toHaveTextContent('Nothing needs you');
    expect(container.querySelector('.size-16')).not.toBeNull();
  });
  it('the normal size keeps the card title and the small disc', () => {
    const { container } = render(<EmptyState variant="page" icon={CircleCheck} title="Nothing needs you" />);
    expect(container.querySelector('.card-title')).toHaveTextContent('Nothing needs you');
    expect(container.querySelector('.size-10')).not.toBeNull();
  });
});
