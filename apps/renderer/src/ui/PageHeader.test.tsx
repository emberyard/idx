import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PageHeader } from './PageHeader';

it('one header: title (h1), one description line, actions on the right, tabs below (ticket 1806)', () => {
  render(<PageHeader testId="h" title="Things" description="About things" actions={<button type="button">Act</button>} tabs={<div data-testid="tabs" />} />);
  const header = screen.getByTestId('h');
  expect(header).toHaveAttribute('data-kit', 'page-header');
  expect(within(header).getByRole('heading', { level: 1, name: 'Things' })).toHaveClass('section-title');
  expect(header.querySelector('[data-page-description]')).toHaveTextContent('About things');
  expect(within(header).getByRole('button', { name: 'Act' }).closest('[data-page-actions]')).not.toBeNull();
  expect(header.lastElementChild).toBe(screen.getByTestId('tabs'));
});
