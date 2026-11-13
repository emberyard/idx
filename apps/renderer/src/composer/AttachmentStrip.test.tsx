import { PASTE_CHIP } from '#config';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStrip } from './AttachmentStrip';
import type { TextAttachment } from './attachments';

const text = (id: string, body: string, preview: string): TextAttachment => ({
  id, kind: 'text', path: null, name: 'Pasted text', previewUrl: null, text: body, lines: 2, preview,
});

describe('AttachmentStrip', () => {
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
    render(<AttachmentStrip items={[text('a', `${preview}\nmore`, preview)]} onRemove={() => undefined} />);
    expect(screen.getByText(preview)).toHaveAttribute('title', preview);
  });
});
