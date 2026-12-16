import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FileIcon } from './FileIcon';

describe('FileIcon (ticket 1777)', () => {
  it('picks by name, folders by open state, special files get the plain mark, and it is decorative', () => {
    const { rerender } = render(<FileIcon name="src/App.tsx" />);
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'react_ts');
    expect(screen.getByTestId('file-icon')).toHaveAttribute('aria-hidden', 'true');
    rerender(<FileIcon name="src" kind="dir" />);
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'folder-src');
    rerender(<FileIcon name="src" kind="dir" open />);
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'folder-src-open');
    rerender(<FileIcon name="dev.sock" kind="other" />);
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'special');
  });

  it('a name with an upstream light icon also renders it, marked for the light theme', () => {
    const { rerender } = render(<FileIcon name="pnpm-lock.yaml" />);
    expect(screen.getByTestId('file-icon-light')).toHaveAttribute('data-icon', 'pnpm_light');
    rerender(<FileIcon name="CLAUDE.md" />);
    expect(screen.queryByTestId('file-icon-light')).toBeNull();
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'claude');
    rerender(<FileIcon name="proj/.claude" kind="dir" />);
    expect(screen.getByTestId('file-icon')).toHaveAttribute('data-icon', 'folder-claude');
  });
});
