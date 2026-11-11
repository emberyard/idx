import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Sheet } from './Misc';

afterEach(() => cleanup());

describe('a sheet opens on its title', () => {
  it('moves focus to the title, not the button that asked to be focused', () => {
    render(
      <Sheet onClose={() => {}} aria-label="Allow this">
        <h2>Allow this</h2>
        <button type="button" autoFocus>Not now</button>
      </Sheet>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Allow this' }));
    expect(screen.getByRole('heading', { name: 'Allow this' }).tabIndex).toBe(-1);
  });
});
