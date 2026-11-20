import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentStrip, fileFacts } from './AttachmentStrip';
import type { Attachment } from './attachments';

/** IDX-1196: a chip says what it is, and removing one does not remove its neighbour. */

describe('fileFacts', () => {
  it('says Folder, a size and a short type, and nothing it does not know', () => {
    expect(fileFacts({ kind: 'dir', name: 'src' })).toBe('Folder');
    expect(fileFacts({ kind: 'file', name: 'spec.pdf', size: 4300 })).toBe('4.2 KB · PDF');
    expect(fileFacts({ kind: 'file', name: 'Makefile' })).toBe('');
    expect(fileFacts({ kind: 'file', name: 'notes.toolong', size: 10 })).toBe('10 B');
    expect(fileFacts({ kind: 'image', name: 'shot.PNG', size: 0 })).toBe('0 B · PNG');
  });
});

describe('AttachmentStrip', () => {
  it('removes the chip that was asked, and a second remove of a gone id is the caller\'s', () => {
    const onRemove = vi.fn();
    const items: Attachment[] = [
      { id: 'a', kind: 'file', path: '/tmp/a.ts', name: 'a.ts', source: 'drop', previewUrl: null },
      { id: 'b', kind: 'dir', path: '/tmp/src', name: 'src', source: 'drop', previewUrl: null },
    ];
    render(<AttachmentStrip items={items} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.ts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove src' }));
    expect(onRemove.mock.calls).toEqual([['a'], ['b']]);
    expect(screen.getByRole('button', { name: /^a\.ts/ })).toHaveAttribute('aria-description', '/tmp/a.ts');
  });
});
