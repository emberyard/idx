import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KEEP_AWAKE } from '#config';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { KeepAwakeNote } from './KeepAwakeNote';

function withNotes() {
  const p = preloadMock();
  let push: (n: { holding: boolean; chats: number; jobs: number }) => void = () => {};
  vi.mocked(p.onKeepAwake).mockImplementation((cb) => { push = cb; return () => {}; });
  return (n: { holding: boolean; chats: number; jobs: number }) => act(() => { push(n); });
}

describe('KeepAwakeNote (IDX-699)', () => {
  it('shows nothing until main says it is holding, then a quiet note whose tooltip says why, and goes when it lets go', () => {
    const push = withNotes();
    render(<KeepAwakeNote />);
    expect(screen.queryByRole('status')).toBeNull();
    push({ holding: true, chats: 2, jobs: 1 });
    const note = screen.getByRole('status', { name: KEEP_AWAKE.copy.indicatorTitle(2, 1) });
    expect(note).not.toHaveTextContent(KEEP_AWAKE.copy.indicatorText);
    expect(note.getAttribute('aria-label')).toMatch(/2 chats working and 1 background job running/);
    push({ holding: false, chats: 0, jobs: 0 });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says "1 chat working" for one chat, a job alone is enough, and a narrow bar keeps the icon with the full sentence as its name', () => {
    const push = withNotes();
    render(<KeepAwakeNote compact />);
    push({ holding: true, chats: 1, jobs: 0 });
    const note = screen.getByRole('status');
    expect(note.getAttribute('aria-label')).toMatch(/1 chat working\./);
    expect(note).not.toHaveTextContent(KEEP_AWAKE.copy.indicatorText);
    push({ holding: true, chats: 0, jobs: 2 });
    expect(screen.getByRole('status').getAttribute('aria-label')).toMatch(/2 background jobs running/);
  });
});
