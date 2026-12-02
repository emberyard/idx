import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { HelperJobsLine } from './HelperJobsLine';
import { JumpToLatest } from './JumpToLatest';

describe('IDX-1599 the "Latest" pill has its own space', () => {
  it('is a band in the column, not an overlay: no absolute or sticky box over the transcript text', () => {
    const { container } = renderWithIdx(<JumpToLatest onJump={() => {}} count={4} />);
    const band = container.querySelector('[data-jump-band]') as HTMLElement;
    expect(band).not.toBeNull();
    expect(band.className).toMatch(/\bh-10\b/);
    expect(container.querySelector('.absolute, .sticky')).toBeNull();
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toHaveTextContent('4 new');
  });
});

describe('IDX-1599 a helper line opens the Agents panel', () => {
  it('says how many commands the helper ran and opens the panel', async () => {
    const { user, store } = renderWithIdx(<HelperJobsLine title="Helper B ran 14 commands" sessionId="s1" />);
    expect(screen.getByText('Helper B ran 14 commands')).toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'agents' });
  });
});
