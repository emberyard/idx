import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PINNED_MARK } from '#config';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionRow } from './SessionRow';

const NOW = Date.now();
const mk = (id: string, pinned: boolean) => makeSession({ id, projectId: 'p1', status: 'idle', title: `Chat ${id}`, pinned } as never);
const state = (s: ReturnType<typeof mk>) => ({ activeProjectId: 'p1', projects: {}, profiles: [], sessions: { [s.id]: s }, messages: { [s.id]: [] } }) as never;

describe('a pinned chat row shows a quiet pin at rest (ticket 1740)', () => {
  it('pinned: the mark is there with its word; unpinned: none', () => {
    const a = mk('a', true);
    const { unmount } = renderWithIdx(<SessionRow session={a} active={false} now={NOW} onSelect={() => undefined} />, { state: state(a) });
    const mark = screen.getByTestId('row-pinned-mark');
    expect(mark).toHaveAttribute('aria-label', PINNED_MARK.label);
    unmount();
    const b = mk('b', false);
    renderWithIdx(<SessionRow session={b} active={false} now={NOW} onSelect={() => undefined} />, { state: state(b) });
    expect(screen.queryByTestId('row-pinned-mark')).toBeNull();
  });
});
