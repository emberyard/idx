import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { AttentionNotifier, type NotifierDeps } from './notifier';

const a = (sessionId: string, kind: AttentionItem['kind'] = 'permission'): AttentionItem => ({ sessionId, projectId: 'p1', kind, since: 1 });

function setup(lists: AttentionItem[][], viewing: { projectId: string; sessionId: string | null } | null = null, prefs: Awaited<ReturnType<NotifierDeps['prefs']>> = { enabled: true, sound: false }, windowIds?: string[]) {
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
    ...(windowIds ? { windowIds: () => windowIds } : {}),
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
    expect(deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Has a question for you' }, expect.any(Function), [expect.objectContaining({ label: 'Open' })], expect.objectContaining({ silent: true, id: 'chat:s2', groupId: 'project:p1' }));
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
  it('IDX-636 a finished reply: no notification, no bounce, no badge by default; the opt-in notifies it (still no bounce, no badge)', async () => {
    const quiet = setup([[], [a('s1', 'done')]]);
    await quiet.n.refresh();
    await quiet.n.refresh();
    expect(quiet.deps.notify).not.toHaveBeenCalled();
    expect(quiet.deps.bounce).not.toHaveBeenCalled();
    expect(quiet.deps.setBadge).toHaveBeenLastCalledWith('');
    const done = setup([[], [a('s1', 'done')]], null, { enabled: true, sound: false, finished: true });
    await done.n.refresh();
    await done.n.refresh();
    expect(done.deps.notify).not.toHaveBeenCalled(); // IDX-1883: the unread mark alone announces nothing
    await done.n.finished({ sessionId: 's1', projectId: 'p1', body: 'The build passes.' });
    expect(done.deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'The build passes.' }, expect.any(Function), [expect.objectContaining({ label: 'Open' })], { silent: true, id: 'chat:s1', groupId: 'project:p1' });
    expect(done.deps.bounce).not.toHaveBeenCalled();
    expect(done.deps.setBadge).toHaveBeenLastCalledWith('');
    await quiet.n.finished({ sessionId: 's1', projectId: 'p1', body: 'The build passes.' });
    expect(quiet.deps.notify).not.toHaveBeenCalled();
  });
  it('IDX-636 an approval among 45 old finished replies: badge 1, one notification for the approval, none for the finished ones', async () => {
    const old = Array.from({ length: 45 }, (_, i) => a(`f${i}`, 'done'));
    const { n, deps } = setup([old, [...old, a('s1', 'permission'), a('f99', 'done')]]);
    await n.refresh();
    await n.refresh();
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.notify).toHaveBeenCalledWith({ title: 'One', body: 'Needs your permission to continue' }, expect.any(Function), expect.anything(), expect.anything());
    expect(deps.bounce).toHaveBeenCalledTimes(1);
  });
  it('IDX-636 the Dock badge follows the windows\' Needs you reports (Stuck / Failing included); a closed window\'s report is dropped', async () => {
    const live = ['w1', 'w2'];
    const { n, deps } = setup([[a('s1', 'permission')]], null, undefined, live);
    await n.refresh();
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
    n.report('w1', ['s1', 'stuck1']);
    expect(deps.setBadge).toHaveBeenLastCalledWith('2');
    n.report('w2', ['s1']);
    expect(deps.setBadge).toHaveBeenLastCalledWith('2');
    live.splice(0, 1);
    n.report('w2', ['s1', 'x']);
    expect(deps.setBadge).toHaveBeenLastCalledWith('2');
    n.report('w2', []);
    expect(deps.setBadge).toHaveBeenLastCalledWith('');
    n.dropWindow('w2');
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
  });
  it('IDX-416 the setting off silences notify and bounce, not the badge', async () => {
    const off = setup([[], [a('s1', 'permission')]], null, { enabled: false, sound: true });
    await off.n.refresh();
    await off.n.refresh();
    expect(off.deps.notify).not.toHaveBeenCalled();
    expect(off.deps.bounce).not.toHaveBeenCalled();
    expect(off.deps.setBadge).toHaveBeenLastCalledWith('1');
    const loud = setup([[], [a('s1', 'question')]], null, { enabled: true, sound: true });
    await loud.n.refresh();
    await loud.n.refresh();
    expect(loud.deps.notify).toHaveBeenCalledWith(expect.anything(), expect.any(Function), expect.anything(), expect.objectContaining({ silent: false }));
  });
  it('IDX-1883 two chats of one project are told apart by the title; a chat named like its project is named once', async () => {
    const { n, deps } = setup([[]], null, { enabled: true, sound: false, finished: true });
    (deps.sessionTitles as ReturnType<typeof vi.fn>).mockResolvedValue({ s1: 'Fix the login bug', s2: 'One' });
    await n.finished({ sessionId: 's1', projectId: 'p1', body: 'Fixed.' });
    await n.finished({ sessionId: 's2', projectId: 'p1', body: 'Fixed.' });
    expect(vi.mocked(deps.notify).mock.calls.map((c) => c[0].title)).toEqual(['One · Fix the login bug', 'One']);
    expect(vi.mocked(deps.notify).mock.calls.map((c) => c[3]?.id)).toEqual(['chat:s1', 'chat:s2']);
  });

  it('IDX-1883 one notice per chat: a permission after a finish shows at once, under the same id', async () => {
    const { n, deps } = setup([[a('s1', 'done')], [a('s1', 'permission')]], null, { enabled: true, sound: false, finished: true });
    const withdraw = vi.fn();
    (deps as NotifierDeps).withdraw = withdraw;
    await n.refresh();
    await n.finished({ sessionId: 's1', projectId: 'p1', body: 'Fixed.' });
    await n.refresh();
    expect(vi.mocked(deps.notify).mock.calls.map((c) => c[3]?.id)).toEqual(['chat:s1', 'chat:s1']);
    expect(withdraw).not.toHaveBeenCalled(); // replaced, never taken away from under the new one
  });

  it('IDX-1883 withdrawn when the chat works again, when the request is answered or dismissed (or it is archived)', async () => {
    for (const before of [a('s1', 'done'), a('s1', 'permission')]) {
      const { n, deps } = setup([[], [before], []], null, { enabled: true, sound: false, finished: true });
      const withdraw = vi.fn();
      (deps as NotifierDeps).withdraw = withdraw;
      await n.refresh();
      await n.refresh();
      if (before.kind === 'done') await n.finished({ sessionId: 's1', projectId: 'p1', body: 'Fixed.' });
      expect(withdraw).not.toHaveBeenCalled();
      await n.refresh();
      expect(withdraw).toHaveBeenCalledWith('chat:s1');
    }
  });

  it('IDX-1883 withdrawn when the chat is opened in a focused window', async () => {
    let front: { projectId: string; sessionId: string } | null = null;
    const { n, deps } = setup([[a('s1', 'done')]], null, { enabled: true, sound: false, finished: true });
    const withdraw = vi.fn();
    const m = new AttentionNotifier({ ...deps, viewing: () => front, withdraw });
    await m.refresh();
    await m.finished({ sessionId: 's1', projectId: 'p1', body: 'Fixed.' });
    m.looked();
    expect(withdraw).not.toHaveBeenCalled();
    front = { projectId: 'p1', sessionId: 's1' };
    m.looked();
    expect(withdraw).toHaveBeenCalledWith('chat:s1');
    void n;
  });

  it('IDX-1883 at start: finished notices an earlier run left go; a request still waiting stays', async () => {
    const { deps } = setup([[a('s2', 'permission')]]);
    const withdraw = vi.fn();
    const n = new AttentionNotifier({ ...deps, withdraw, delivered: async () => [
      { id: 'chat:s1', body: 'Fixed the login.' }, { id: 'chat:s2', body: 'Needs your permission to continue' },
      { id: 'A1B2', body: 'Fix login: Finished' }, { id: 'C3D4', body: 'Finished' }, { id: 'E5F6', body: 'IDX 1.2 is ready' },
    ] });
    await n.refresh();
    expect(withdraw.mock.calls.map((c) => c[0])).toEqual(['chat:s1', 'A1B2', 'C3D4']);
  });

  it('quiet hours and a switched-off kind silence the banner and the bounce, not the badge', async () => {
    const quiet = setup([[], [a('s1', 'permission')]], null, { enabled: true, sound: false, quietStart: 22, quietEnd: 7 });
    const n = new AttentionNotifier({ ...quiet.deps, hour: () => 23 });
    await n.refresh();
    await n.refresh();
    expect(quiet.deps.notify).not.toHaveBeenCalled();
    expect(quiet.deps.bounce).not.toHaveBeenCalled();
    expect(quiet.deps.setBadge).toHaveBeenLastCalledWith('1');
    const questionsOff = setup([[], [a('s1', 'question'), a('s2', 'permission')]], null, { enabled: true, sound: false, question: false });
    await questionsOff.n.refresh();
    await questionsOff.n.refresh();
    expect(questionsOff.deps.notify).toHaveBeenCalledTimes(1);
    expect(questionsOff.deps.bounce).toHaveBeenCalledTimes(1);
  });
  it('a snoozed chat keeps its badge and skips the banner', async () => {
    const { n, deps } = setup([[], [a('s1', 'permission')]]);
    const snoozed = new AttentionNotifier({ ...deps, snoozedIds: async () => ['s1'] });
    await snoozed.refresh();
    await snoozed.refresh();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.setBadge).toHaveBeenLastCalledWith('1');
  });
  it('coalesces overlapping refreshes', async () => {
    const { n, deps } = setup([[], [], []]);
    await Promise.all([n.refresh(), n.refresh(), n.refresh()]);
    expect(deps.list).toHaveBeenCalledTimes(2);
  });

  it('a notify that throws is retried later and does not drop the other new chats', async () => {
    const items = [a('s1'), a('s2'), a('s3')];
    const { n, deps } = setup([[], items, items]);
    let calls = 0;
    (deps.notify as ReturnType<typeof vi.fn>).mockImplementation(() => { calls += 1; if (calls === 1) throw new Error('nope'); });
    await n.refresh();
    await expect(n.refresh()).resolves.toBeUndefined();
    expect(deps.notify).toHaveBeenCalledTimes(3);
    (deps.notify as ReturnType<typeof vi.fn>).mockReset();
    await n.refresh();
    expect(deps.notify).toHaveBeenCalledTimes(1);
  });

  it('the summary is about the held chats, even when an older chat is the one on screen', async () => {
    const lists: AttentionItem[][] = [
      [a('A')],
      [a('A'), a('B'), a('C'), a('D'), a('E')],
    ];
    let timer: (() => void) | null = null;
    const focusSession = vi.fn();
    const notify = vi.fn();
    const n = new AttentionNotifier({
      list: async () => lists.shift() ?? [],
      setBadge: () => {},
      setDock: () => {},
      notify,
      viewing: () => ({ projectId: 'p1', sessionId: 'A' }),
      prefs: async () => ({ enabled: true, sound: false }),
      bounce: () => {},
      projectName: () => 'One',
      focusSession,
      sessionTitles: async () => ({}),
      pendingPermission: async () => null,
      allowOnce: async () => true,
      log: () => {},
      now: () => 0,
      setTimer: (fn) => { timer = fn; return 1; },
    });
    await n.refresh();
    notify.mockClear();
    await n.refresh();
    expect(timer).toEqual(expect.any(Function));
    notify.mockClear();
    timer!();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringMatching(/more chat/) }), expect.any(Function), [], { silent: true });
    const open = notify.mock.calls[0]![1] as () => void;
    open();
    expect(focusSession).toHaveBeenCalledWith('p1', 'E');
  });
});
