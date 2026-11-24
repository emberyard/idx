import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DRAFT_STASH } from '#config';
import { StashNote } from './DraftNotes';
import { tipOf } from '../test/tooltip';

describe('StashNote', () => {
  it('the line the narrow window clips keeps the full draft on hover', () => {
    const text = `word ${'x'.repeat(DRAFT_STASH.previewChars)}`;
    render(<StashNote list={[{ text, attachments: [] }]} onRestore={() => undefined} onDrop={() => undefined} />);
    expect(screen.getByTestId('stash-note').querySelector('.truncate')).not.toHaveAttribute('title');
    expect(tipOf(screen.getByTestId('stash-note').querySelector('.truncate')!)).toBe(text);
    // ticket 1191: a screen reader keeps the full draft (the old title was its description), read once: no aria-describedby on top.
    const line = screen.getByTestId('stash-note').querySelector('.truncate')!;
    expect(line).toHaveAttribute('aria-description', text);
    expect(line).not.toHaveAttribute('aria-describedby');
  });
});
