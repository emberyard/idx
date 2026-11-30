import { PASTE_CHIP } from '#config';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStrip, fileFacts } from './AttachmentStrip';
import type { Attachment, TextAttachment } from './attachments';
import { clipEverything, tipOf } from '../test/tooltip';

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

const text = (id: string, body: string, preview: string): TextAttachment => ({
  id, kind: 'text', path: null, name: 'Pasted text', previewUrl: null, text: body, lines: 2, preview,
});

describe('AttachmentStrip pasted text (IDX-1196)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('does not throw when the clipboard is missing', () => {
    const nav = navigator as Navigator & { clipboard?: Clipboard };
    const prev = nav.clipboard;
    Object.defineProperty(nav, 'clipboard', { configurable: true, value: undefined });
    try {
      render(<AttachmentStrip items={[text('a', 'hello\nworld', 'hello')]} onRemove={() => undefined} />);
      fireEvent.click(screen.getByRole('button', { name: /show preview/ }));
      expect(() => fireEvent.click(screen.getByRole('button', { name: PASTE_CHIP.copy }))).not.toThrow();
      expect(screen.getByRole('button', { name: PASTE_CHIP.copy })).toHaveTextContent(PASTE_CHIP.copyShort);
    } finally {
      Object.defineProperty(nav, 'clipboard', { configurable: true, value: prev });
    }
  });

  it('a copy that finishes after another chip is open does not mark that chip Copied', async () => {
    const nav = navigator as Navigator & { clipboard?: Clipboard };
    const prev = nav.clipboard;
    let release: () => void = () => undefined;
    const writeText = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    Object.defineProperty(nav, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<AttachmentStrip items={[text('a', 'alpha text', 'alpha'), text('b', 'beta text', 'beta')]} onRemove={() => undefined} />);
      const chips = () => screen.getAllByRole('button', { name: /preview/ });
      fireEvent.click(chips()[0]!);
      fireEvent.click(screen.getByRole('button', { name: PASTE_CHIP.copy }));
      fireEvent.click(chips()[1]!);
      await act(async () => { release(); });
      expect(screen.getByRole('button', { name: PASTE_CHIP.copy })).toHaveTextContent(PASTE_CHIP.copyShort);
    } finally {
      Object.defineProperty(nav, 'clipboard', { configurable: true, value: prev });
    }
  });

  it('the preview the chip clips keeps the full preview on hover', () => {
    const preview = 'first line of a long paste that the chip cannot show';
    const undo = clipEverything();
    try {
      render(<AttachmentStrip items={[text('a', `${preview}\nmore`, preview)]} onRemove={() => undefined} />);
      const line = screen.getByText(preview);
      expect(line).not.toHaveAttribute('title');
      expect(tipOf(line)).toBe(preview);
    } finally { undo(); }
  });
});
