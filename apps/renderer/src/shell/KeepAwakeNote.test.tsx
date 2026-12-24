import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KEEP_AWAKE } from '#config';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { useKeepAwake } from './KeepAwakeNote';

function withNotes() {
  const p = preloadMock();
  let push: (n: { holding: boolean; chats: number; jobs: number }) => void = () => {};
  vi.mocked(p.onKeepAwake).mockImplementation((cb) => { push = cb; return () => {}; });
  return (n: { holding: boolean; chats: number; jobs: number }) => act(() => { push(n); });
}

function Probe() {
  const awake = useKeepAwake();
  return <p data-testid="awake">{awake ? awake.why : 'not holding'}</p>;
}

describe('useKeepAwake (IDX-699, IDX-1160: the header menu shows it, not an icon in the bar)', () => {
  it('reports nothing until main says it is holding, then says why, and goes when it lets go', () => {
    const push = withNotes();
    render(<Probe />);
    expect(screen.getByTestId('awake')).toHaveTextContent('not holding');
    push({ holding: true, chats: 2, jobs: 1 });
    expect(screen.getByTestId('awake')).toHaveTextContent(KEEP_AWAKE.copy.indicatorTitle(2, 1));
    expect(screen.getByTestId('awake').textContent).toMatch(/2 chats working and 1 background task running/);
    push({ holding: false, chats: 0, jobs: 0 });
    expect(screen.getByTestId('awake')).toHaveTextContent('not holding');
  });

  it('says "1 chat working" for one chat, and a job alone is enough', () => {
    const push = withNotes();
    render(<Probe />);
    push({ holding: true, chats: 1, jobs: 0 });
    expect(screen.getByTestId('awake').textContent).toMatch(/1 chat working\./);
    push({ holding: true, chats: 0, jobs: 2 });
    expect(screen.getByTestId('awake').textContent).toMatch(/2 background tasks running/);
  });
});
