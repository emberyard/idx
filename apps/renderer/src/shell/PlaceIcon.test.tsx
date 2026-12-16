import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { PlaceIcon } from './PlaceIcon';

// ticket 1772: a sandbox project is the same folder as a normal project with a flask inside, closed and open.
const icon = (kind: 'repo' | 'sandbox', open: boolean) => {
  const { container } = render(<PlaceIcon project={makeProject({ id: 'p', kind, quick: false })} open={open} className="size-icon" />);
  return container.querySelector('svg')!;
};

it('a sandbox draws the folder with a flask, closed', () => {
  const svg = icon('sandbox', false);
  expect(svg.getAttribute('data-kind')).toBe('sandbox');
  expect(svg.classList.contains('lucide-folder-flask')).toBe(true);
  expect(svg.querySelectorAll('path')).toHaveLength(2);
});

it('a sandbox draws the open folder with a flask when expanded', () => {
  expect(icon('sandbox', true).classList.contains('lucide-folder-open-flask')).toBe(true);
});

it('a normal project is still the plain folder (one path, no flask)', () => {
  const closed = icon('repo', false);
  expect(closed.classList.contains('lucide-folder')).toBe(true);
  expect(closed.querySelectorAll('path')).toHaveLength(1);
  expect(icon('repo', true).classList.contains('lucide-folder-open')).toBe(true);
});

it('the sandbox folder matches the plain folders: 24 grid, stroke 2, currentColor, size class', () => {
  const s = icon('sandbox', false);
  expect(s.getAttribute('viewBox')).toBe('0 0 24 24');
  expect(s.getAttribute('stroke')).toBe('currentColor');
  expect(s.getAttribute('stroke-width')).toBe('2');
  expect(s.classList.contains('size-icon')).toBe(true);
});
