import { RENDERER } from '#config';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { Composer } from './Composer';

const min = RENDERER.placement.composerHintMinWidth;
const state = {
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
  profiles: [makeProfile({ id: 'personal', label: 'A very long personal profile label' })],
};

describe('Composer toolbar on a narrow column (IDX-15)', () => {
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('hides the queue hint below the configured width and shows it again when roomy', () => {
    ro = installResizeObserver();
    renderWithIdx(<Composer />, { state });
    expect(screen.getByText(/to queue/)).toBeInTheDocument(); // unmeasured = roomy
    ro.resizeAll(430); // the slab in a 470 chat column
    expect(screen.queryByText(/to queue/)).toBeNull();
    ro.resizeAll(min + 1);
    expect(screen.getByText(/to queue/)).toBeInTheDocument();
  });

  it('the toolbar wraps as a last resort and picker labels truncate instead of overlapping', () => {
    ro = installResizeObserver();
    renderWithIdx(<Composer />, { state });
    const toolbar = screen.getByRole('group', { name: 'Message options' });
    expect(toolbar).toHaveClass('flex-wrap');
    const pickers = screen.getByRole('group', { name: 'Session settings' });
    expect(pickers).toHaveClass('min-w-0', 'flex-1');
    for (const name of [/^Model:/, /^Profile:/]) {
      const chip = screen.getByRole('button', { name });
      expect(chip).toHaveClass('min-w-0', 'shrink!');
      expect(chip.querySelector('.truncate')).not.toBeNull();
    }
    expect(screen.getByRole('button', { name: /^Profile:/ }).querySelector('.truncate')).toHaveTextContent('A very long personal profile label');
  });
});
