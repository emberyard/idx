import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { AttentionNotifier, type NotifierDeps } from './notifier';

const a = (sessionId: string, kind: AttentionItem['kind'] = 'permission'): AttentionItem => ({ sessionId, projectId: 'p1', kind, since: 1 });

function setup(lists: AttentionItem[][], focused = false) {
  const clicks: Array<() => void> = [];
  const deps: NotifierDeps = {
    list: vi.fn(async () => lists.shift() ?? []),
    setBadge: vi.fn(),
    setDock: vi.fn(),
    sessionTitles: vi.fn(async () => ({})),
    pendingPermission: vi.fn(async () => null),
    allowOnce: vi.fn(async () => true),
    notify: vi.fn((_copy, onClick) => { clicks.push(onClick); }),
    appFocused: () => focused,
    projectName: (id) => (id === 'p1' ? 'One' : undefined),
    focusSession: vi.fn(),
    log: () => {},
  };
  return { n: new AttentionNotifier(deps), deps, clicks };
}

describe('AttentionNotifier', () => {
  it('first refresh sets the badge but does not notify pre-existing items', async () => {
    const { n, deps } = setup([[a('s1'), a('s2')]]);
    await n.refresh();
    expect(deps.setBadge).toHaveBeenCalledWith('2');
    expect(deps.notify).not.toHaveBeenCalled();
  });
  it('notifies new items when unfocused; click focuses the session', async () => {
    const { n, deps, clicks } = setup([[a('s1')], [a('s1'), a('s2', 'question')]]);
    await n.refresh();
    await n.refresh();
    expect(deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Has a question for you' }, expect.any(Function), [expect.objectContaining({ label: 'Open' })]);
    clicks[0]!();
    expect(deps.focusSession).toHaveBeenCalledWith('p1', 's2');
  });
  it('does not notify while the app is focused', async () => {
    const { n, deps } = setup([[], [a('s1')]], true);
    await n.refresh();
    await n.refresh();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
  });
  it('coalesces overlapping refreshes', async () => {
    const { n, deps } = setup([[], [], []]);
    await Promise.all([n.refresh(), n.refresh(), n.refresh()]);
    expect(deps.list).toHaveBeenCalledTimes(2);
  });
});
