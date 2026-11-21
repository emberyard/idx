import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { AttentionNotifier, type NotifierDeps, type NotifyAction } from './notifier';

const a = (sessionId: string, kind: AttentionItem['kind'] = 'permission', since = 1): AttentionItem => ({ sessionId, projectId: 'p1', kind, since });

function setup(lists: AttentionItem[][], pending: { id: string; tool: string; input: unknown } | null = { id: 'perm1', tool: 'Bash', input: { command: 'pnpm test' } }) {
  const shown: Array<{ copy: { title: string; body: string }; actions: NotifyAction[] }> = [];
  const deps: NotifierDeps = {
    list: vi.fn(async () => lists.shift() ?? []),
    setBadge: vi.fn(),
    setDock: vi.fn(),
    sessionTitles: vi.fn(async () => ({ s1: 'Fix login' })),
    notify: vi.fn((copy, _onClick, actions) => { shown.push({ copy, actions }); }),
    viewing: () => null,
    prefs: async () => ({ enabled: true, sound: false }),
    bounce: () => {},
    projectName: () => 'idx',
    focusSession: vi.fn(),
    pendingPermission: vi.fn(async () => pending),
    allowOnce: vi.fn(async () => true),
    denyOnce: vi.fn(async () => true),
    log: () => {},
  };
  return { n: new AttentionNotifier(deps), deps, shown };
}

describe('notification actions (IDX-30)', () => {
  it('a permission notification names the request and offers Allow, Deny and Open while nothing is focused', async () => {
    const { n, deps, shown } = setup([[], [a('s1')]]);
    await n.refresh();
    await n.refresh();
    expect(deps.viewing()).toBeNull();
    expect(shown[0]?.copy).toEqual({ title: 'idx', body: 'Fix login: Needs your permission: Bash: pnpm test' });
    expect(shown[0]?.actions.map((x) => x.label)).toEqual(['Allow', 'Deny', 'Open']);
    await shown[0]?.actions[0]?.run();
    expect(deps.allowOnce).toHaveBeenCalledWith('s1', 'perm1');
    expect(deps.focusSession).not.toHaveBeenCalled();
    await shown[0]?.actions[1]?.run();
    expect(deps.denyOnce).toHaveBeenCalledWith('s1', 'perm1');
    shown[0]?.actions[2]?.run();
    expect(deps.focusSession).toHaveBeenCalledWith('p1', 's1');
  });
  it('if Allow is refused (already answered), it opens the session instead', async () => {
    const { n, deps, shown } = setup([[], [a('s1')]]);
    vi.mocked(deps.allowOnce).mockResolvedValue(false);
    await n.refresh();
    await n.refresh();
    await shown[0]?.actions[0]?.run();
    expect(deps.focusSession).toHaveBeenCalledWith('p1', 's1');
  });
  it('no pending permission found: plain copy and Open only; other kinds get Open only', async () => {
    const { n, shown } = setup([[], [a('s1'), a('s2', 'question')]], null);
    await n.refresh();
    await n.refresh();
    expect(shown.map((s) => s.actions.map((x) => x.label))).toEqual([['Open'], ['Open']]);
    expect(shown[0]?.copy.body).toBe('Fix login: Needs your permission to continue');
  });
  it('every refresh updates the Dock menu with what waits on you (even while focused)', async () => {
    const { n, deps } = setup([[a('s1')]]);
    await n.refresh();
    expect(deps.setDock).toHaveBeenCalledWith([{ sessionId: 's1', projectId: 'p1', label: 'idx — Fix login' }]);
  });
});
