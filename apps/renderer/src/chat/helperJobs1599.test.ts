import { describe, expect, it } from 'vitest';
import type { Message } from '../host/rpc';
import { buildTimeline, HELPER_JOBS_PREFIX } from './timeline';

// IDX-1599 point 8: a helper's own background-command rows do not appear in the lead chat's thread; one quiet line stands for them.
const m = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's1', role, parts, ts } as Message);
const task = (taskId: string, taskType: string, extra: Record<string, unknown> = {}) => ({ type: 'task', taskId, taskType, description: taskId, status: 'completed', background: true, startedAt: 1, ...extra }) as never;
const end = (taskId: string) => ({ type: 'notice', kind: 'task_done', taskId, title: 'Background task finished', tone: 'info', detail: 'Background command "x" completed (exit code 0)' }) as never;

const thread = (): Message[] => [
  m('u1', 'user', [{ type: 'text', text: 'go' }], 1),
  m('a1', 'assistant', [{ type: 'text', text: 'working' }], 2),
  m('t-h', 'system', [task('h1', 'local_agent', { description: 'Helper B', subagentType: 'Explore' })], 3),
  m('t-1', 'system', [task('c1', 'local_bash', { parentTaskId: 'h1' })], 4),
  m('t-2', 'system', [task('c2', 'local_bash', { parentTaskId: 'h1' })], 4),
  m('t-3', 'system', [task('c3', 'local_bash', { parentTaskId: 'h1' })], 4),
  m('t-own', 'system', [task('own', 'local_bash')], 4),
  m('n1', 'system', [end('c1')], 5),
  m('n2', 'system', [end('c2')], 6),
  m('n3', 'system', [end('c3')], 7),
  m('n-own', 'system', [end('own')], 8),
] as Message[];

describe('IDX-1599 a helper\'s own commands fold into one line', () => {
  it('three helper commands become ONE line naming the helper and the count; the lead\'s own job keeps its row', () => {
    const notices = buildTimeline(thread(), false).filter((i) => i.kind === 'notice');
    const helper = notices.filter((i) => i.id.startsWith(HELPER_JOBS_PREFIX));
    expect(helper).toHaveLength(1);
    expect(helper[0]!.kind === 'notice' && helper[0]!.part.title).toBe('Helper B ran 3 commands');
    const rest = notices.filter((i) => !i.id.startsWith(HELPER_JOBS_PREFIX));
    expect(rest).toHaveLength(1);
    expect(rest[0]!.kind === 'notice' && rest[0]!.part.taskId).toBe('own');
  });
  it('without a task that says its parent, a job end stays a row (the data cannot tell it from the lead\'s)', () => {
    const msgs = thread().filter((x) => x.id !== 't-h');
    const notices = buildTimeline(msgs, false).filter((i) => i.kind === 'notice');
    expect(notices.some((i) => i.id.startsWith(HELPER_JOBS_PREFIX))).toBe(false);
  });
});
