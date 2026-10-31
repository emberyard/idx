import { describe, expect, it } from 'vitest';
import { nextCronFire, scheduledJobs } from '../src/scheduled.js';
import type { Message } from '../src/schemas/entities.js';

const T0 = new Date(2026, 9, 31, 10, 0, 0).getTime();
let n = 0;
const use = (ts: number, name: string, input: unknown, out?: { output: string; isError?: boolean; data?: unknown }): Message[] => {
  const id = `t${++n}`;
  const msgs: Message[] = [{ id: `m${id}`, sessionId: 's', role: 'assistant', ts, parts: [{ type: 'tool_use', id, name, input }] }];
  if (out) msgs.push({ id: `r${id}`, sessionId: 's', role: 'user', ts: ts + 1, parts: [{ type: 'tool_result', id, output: out.output, isError: out.isError ?? false, ...(out.data === undefined ? {} : { data: out.data }) }] });
  return msgs;
};

describe('nextCronFire', () => {
  it('steps, ranges and pinned dates', () => {
    expect(nextCronFire('*/5 * * * *', T0)).toBe(T0 + 5 * 60_000);
    expect(nextCronFire('30 14 31 10 *', T0)).toBe(new Date(2026, 9, 31, 14, 30).getTime());
    expect(nextCronFire('0 9 * * 1-5', T0)).toBe(new Date(2026, 10, 2, 9, 0).getTime()); // 31 Oct 2026 is a Saturday
    expect(nextCronFire('30 14 28 2 *', T0)).toBe(new Date(2027, 1, 28, 14, 30).getTime());
  });
  it('malformed is null, never a guess', () => {
    expect(nextCronFire('every day', T0)).toBeNull();
    expect(nextCronFire('61 * * * *', T0)).toBeNull();
    expect(nextCronFire('* * * *', T0)).toBeNull();
  });
});

describe('scheduledJobs', () => {
  it('lists a recurring job with its id, a one-shot until it fired', () => {
    const msgs = [
      ...use(T0, 'CronCreate', { cron: '*/10 * * * *', prompt: 'check the build' }, { output: 'Scheduled job id abc123', }),
      ...use(T0, 'CronCreate', { cron: '30 10 31 10 *', prompt: 'remind me', recurring: false }, { output: '', data: { id: 'once1' } }),
    ];
    const at = scheduledJobs(msgs, T0 + 60_000);
    expect(at.map((j) => [j.jobId, j.recurring, j.prompt])).toEqual([['abc123', true, 'check the build'], ['once1', false, 'remind me']]); // soonest first
    expect(scheduledJobs(msgs, T0 + 61 * 60_000).map((j) => j.jobId)).toEqual(['abc123']); // one-shot 10:30 + 30 min grace passed
  });
  it('CronDelete removes, an error result never made a job, recurring expires after 7 days', () => {
    const msgs = [
      ...use(T0, 'CronCreate', { cron: '*/5 * * * *', prompt: 'a' }, { output: 'id: j1' }),
      ...use(T0 + 10, 'CronCreate', { cron: '*/5 * * * *', prompt: 'b' }, { output: 'bad cron', isError: true }),
      ...use(T0 + 20, 'CronCreate', { cron: '*/5 * * * *', prompt: 'c' }, { output: 'id: j3' }),
      ...use(T0 + 30, 'CronDelete', { id: 'j1' }, { output: 'ok' }),
    ];
    expect(scheduledJobs(msgs, T0 + 1000).map((j) => j.jobId)).toEqual(['j3']);
    expect(scheduledJobs(msgs, T0 + 8 * 86_400_000)).toEqual([]);
  });
  it('a wake-up is replaced by the next one and ended by stop', () => {
    const a = use(T0, 'ScheduleWakeup', { delaySeconds: 600, prompt: 'loop', reason: 'wait' });
    const b = use(T0 + 5, 'ScheduleWakeup', { delaySeconds: 1200, prompt: 'loop', reason: 'wait' });
    const jobs = scheduledJobs([...a, ...b], T0 + 100);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.nextAt).toBe(T0 + 5 + 1_200_000);
    expect(scheduledJobs([...a, ...b, ...use(T0 + 9, 'ScheduleWakeup', { stop: true })], T0 + 100)).toEqual([]);
    expect(scheduledJobs([...a], T0 + 600_000 + 31 * 60_000)).toEqual([]); // fired, grace over
  });
  it('jobs made before the CLI process started died with it', () => {
    const msgs = use(T0, 'CronCreate', { cron: '*/5 * * * *', prompt: 'a' }, { output: 'id: j1' });
    expect(scheduledJobs(msgs, T0 + 100, T0 + 50)).toEqual([]);
  });
});
