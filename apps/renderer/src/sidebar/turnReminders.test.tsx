import { TURN } from '#config';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdxProvider } from '../store/context';
import { createIdxStore } from '../store/store';
import { makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { resetTurnReminders, TurnReminders } from './TurnFilter';

/**
 * IDX-1196: a flag reminder arms one timer. When that timer fires it has to look again, because a second
 * reminder can still be in the future (`TURN.flag.timerMaxMs` exists for the same reason). Marking a
 * reminder fired before its chat is on screen spends it.
 */
describe('flag reminders (IDX-1196)', () => {
  const titles = () => useToasts.getState().items.filter((i) => !i.leaving).map((i) => i.title);

  beforeEach(() => {
    vi.useFakeTimers();
    resetTurnReminders();
    useToasts.setState({ items: [] });
    usePrefs.setState({ turnMarks: {} });
  });
  afterEach(() => { vi.useRealTimers(); });

  function mount(sessions: Record<string, ReturnType<typeof makeSession>>) {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx' }) },
      sessions,
    });
    const view = render(<IdxProvider store={store} client={createFakeHost()}><TurnReminders /></IdxProvider>);
    return { store, ...view };
  }

  it('toasts a later reminder after an earlier one has fired', () => {
    const now = Date.now();
    usePrefs.setState({
      turnMarks: {
        a: { flagAt: 1, remindAt: now + 100 },
        b: { flagAt: 1, remindAt: now + 5_000 },
      },
    });
    mount({
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Alpha', providerSessionId: 'pa' }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Beta', providerSessionId: 'pb' }),
    });
    act(() => { vi.advanceTimersByTime(200); });
    expect(titles()).toEqual([TURN.flag.reminderToast('Alpha')]);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(titles()).toEqual([TURN.flag.reminderToast('Alpha'), TURN.flag.reminderToast('Beta')]);
  });

  it('does not spend a reminder whose chat is missing when the timer fires', () => {
    const now = Date.now();
    usePrefs.setState({ turnMarks: { a: { flagAt: 1, remindAt: now + 100 } } });
    const session = makeSession({ id: 'a', projectId: 'p1', title: 'Alpha', providerSessionId: 'pa' });
    const { store } = mount({ a: session });
    act(() => { store.setState({ sessions: {} }); });
    act(() => { vi.advanceTimersByTime(200); });
    expect(titles()).toEqual([]);
    act(() => { store.setState({ sessions: { a: session } }); });
    act(() => { vi.advanceTimersByTime(TURN.flag.timerSlackMs + 50); });
    expect(titles()).toEqual([TURN.flag.reminderToast('Alpha')]);
  });
});
