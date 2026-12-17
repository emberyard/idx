import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { PlaceIcon } from './PlaceIcon';

// ticket 1815: every project, a sandbox included, is the same plain folder (closed and open); no special icon.
const icon = (kind: 'repo' | 'sandbox', open: boolean) => {
  const { container } = render(<PlaceIcon project={makeProject({ id: 'p', kind, quick: false })} open={open} className="size-icon" />);
  return container.querySelector('svg')!;
};

it('a sandbox draws the same plain folder as any project, closed and open', () => {
  const closed = icon('sandbox', false);
  expect(closed.getAttribute('data-kind')).toBe('sandbox');
  expect(closed.classList.contains('lucide-folder')).toBe(true);
  expect(closed.querySelectorAll('path')).toHaveLength(1);
  expect(icon('sandbox', true).classList.contains('lucide-folder-open')).toBe(true);
});

it('a normal project is the plain folder', () => {
  expect(icon('repo', false).classList.contains('lucide-folder')).toBe(true);
  expect(icon('repo', true).classList.contains('lucide-folder-open')).toBe(true);
  expect(icon('repo', false).classList.contains('size-icon')).toBe(true);
});
