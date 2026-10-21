import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { AttentionNotifier, type NotifierDeps } from './notifier';

const a = (sessionId: string, kind: AttentionItem['kind'] = 'permission'): AttentionItem => ({ sessionId, projectId: 'p1', kind, since: 1 });

function setup(lists: AttentionItem[][], viewing: { projectId: string; sessionId: string | null } | null = null, prefs = { enabled: true, sound: false }) {
  const clicks: Array<() => void> = [];
  const deps: NotifierDeps = {
    list: vi.fn(async () => lists.shift() ?? []),
    setBadge: vi.fn(),
    setDock: vi.fn(),
    sessionTitles: vi.fn(async () => ({})),
    pendingPermission: vi.fn(async () => null),
    allowOnce: vi.fn(async () => true),
    notify: vi.fn((_copy, onClick) => { clicks.push(onClick); }),
    viewing: () => viewing,
    prefs: async () => prefs,
    bounce: vi.fn(),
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
    expect(deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Has a question for you' }, expect.any(Function), [expect.objectContaining({ label: 'Open' })], { silent: true });
    clicks[0]!();
    expect(deps.focusSession).toHaveBeenCalledWith('p1', 's2');
  });
  it('IDX-416 does not notify for the chat he is looking at, but does for any other chat while the window is focused', async () => {
    const { n, deps } = setup([[], [a('s1')], [a('s1'), a('s2')]], { projectId: 'p1', sessionId: 's1' });
    await n.refresh();
    await n.refresh();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
    await n.refresh();
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.bounce).toHaveBeenCalledTimes(1);
  });
  it('IDX-416 a finished reply notifies without a bounce and counts in the badge; the setting off silences notify and bounce, not the badge', async () => {
    const done = setup([[], [a('s1', 'done')]]);
    await done.n.refresh();
    await done.n.refresh();
    expect(done.deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Finished' }, expect.any(Function), [expect.objectContaining({ label: 'Open' })], { silent: true });
    expect(done.deps.bounce).not.toHaveBeenCalled();
    expect(done.deps.setBadge).toHaveBeenLastCalledWith('1');
    const off = setup([[], [a('s1', 'permission')]], null, { enabled: false, sound: true });
    await off.n.refresh();
    await off.n.refresh();
    expect(off.deps.notify).not.toHaveBeenCalled();
    expect(off.deps.bounce).not.toHaveBeenCalled();
    expect(off.deps.setBadge).toHaveBeenLastCalledWith('1');
    const loud = setup([[], [a('s1', 'question')]], null, { enabled: true, sound: true });
    await loud.n.refresh();
    await loud.n.refresh();
    expect(loud.deps.notify).toHaveBeenCalledWith(expect.anything(), expect.any(Function), expect.anything(), { silent: false });
  });
  it('IDX-416 the chat title leads the notification line so two chats of one project are told apart', async () => {
    const { n, deps } = setup([[], [a('s1', 'done')]]);
    (deps.sessionTitles as ReturnType<typeof vi.fn>).mockResolvedValue({ s1: 'Fix the login bug' });
    await n.refresh();
    await n.refresh();
    expect(deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Fix the login bug: Finished' }, expect.any(Function), expect.anything(), expect.anything());
  });
  it('coalesces overlapping refreshes', async () => {
    const { n, deps } = setup([[], [], []]);
    await Promise.all([n.refresh(), n.refresh(), n.refresh()]);
    expect(deps.list).toHaveBeenCalledTimes(2);
  });
});
