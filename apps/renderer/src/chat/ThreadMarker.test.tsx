import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { ThreadMarker, threadMarkerText } from './ThreadMarker';

describe('ThreadMarker', () => {
  it('is one separator named by its words, its two sides and its detail', () => {
    renderWithIdx(<ThreadMarker kind="handoff" label="Continued in" from={{ agent: 'claude', label: 'Opus' }} to={{ agent: 'codex', label: 'Codex' }} />);
    const line = screen.getByRole('separator', { name: 'Continued in Opus to Codex' });
    expect(line.closest('[data-thread-marker]')).toHaveAttribute('data-thread-marker', 'handoff');
    // v5: a hairline each side and the names in words: no marks, no icons.
    expect(line.querySelectorAll('[data-cli-mark], svg')).toHaveLength(0);
    expect(line.querySelectorAll('[data-marker-side]')).toHaveLength(2);
  });

  it('says the detail after a middle dot and has no button without a body', () => {
    renderWithIdx(<ThreadMarker kind="compacted" label="Context compacted" detail="91k→12k tokens" />);
    expect(screen.getByRole('separator', { name: 'Context compacted · 91k→12k tokens' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens its body from the words, and keeps an action beside them', async () => {
    renderWithIdx(
      <ThreadMarker kind="repaired" label="Replayed rows hidden" action={<button type="button">Show raw transcript</button>}>
        <p>What was carried over</p>
      </ThreadMarker>,
    );
    expect(screen.queryByText('What was carried over')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Replayed rows hidden/ }));
    expect(screen.getByText('What was carried over')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show raw transcript' })).toBeInTheDocument();
  });

  it('a limit that stopped the chat is stronger ink, never amber or red', () => {
    const { container } = renderWithIdx(<ThreadMarker kind="limit" tone="attention" label="Usage limit reached" />);
    expect(container.innerHTML).not.toMatch(/danger|attn/);
    expect(container.querySelector('.text-foreground')).not.toBeNull();
  });

  it('plain words for a one-sided change', () => {
    expect(threadMarkerText({ kind: 'model', label: 'Model changed', to: { label: 'Opus' } })).toBe('Model changed Opus');
  });
});
