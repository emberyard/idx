import { describe, expect, it, vi } from 'vitest';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import type { Message } from '@idx/protocol/schemas';
import { SupervisorService } from '../src/supervisor/supervisor-service.js';

const MIN = 60_000;
const T0 = 50_000_000;
const msg = (parts: Message['parts'], id = 'm1'): Message => ({ id, sessionId: 's1', role: 'assistant', ts: T0, parts });

/** ticket 1923: the one stuck rule. */
function make(messages: Message[], exact = true) {
  let now = T0;
  const stuck = vi.fn();
  const svc = new SupervisorService({
    now: () => now, log: () => undefined, allowed: () => true,
    chats: () => [{ id: 's1', status: 'working', lastEventAt: T0, who: 'Claude', exact }],
    messages: () => messages, settings: () => ({ off: [], limits: {}, budgetUsd: null }),
    names: () => ({ project: 'P', chat: 'C' }), time: () => null, raised: vi.fn(), stuck,
  });
  const run = (ms: number): void => { for (let t = 0; t < ms; t += MIN) { now += MIN; svc.tick(); } };
  return { svc, stuck, run, sleep: (ms: number) => { now += ms; svc.tick(); } };
}
const said = (s: ReturnType<typeof make>): unknown => s.stuck.mock.calls.at(-1)?.[0];

describe('a working chat that goes quiet', () => {
  it('is said after ten minutes, and taken back by Wait until the wait is over', () => {
    const s = make([msg([{ type: 'text', text: 'ok' }])]);
    s.run(9 * MIN);
    expect(s.stuck).not.toHaveBeenCalled();
    s.run(2 * MIN);
    expect(said(s)).toEqual({ chats: [{ sessionId: 's1', lastAt: T0 }] });
    s.svc.wait('s1');
    expect(said(s)).toEqual({ chats: [] });
    s.run(SUPERVISOR.waitMs + MIN);
    expect(said(s)).toEqual({ chats: [{ sessionId: 's1', lastAt: T0 }] });
  });
  it('is not quiet while a tool step is running', () => {
    const s = make([msg([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'xcodebuild' } }])]);
    s.run(30 * MIN);
    expect(s.stuck).not.toHaveBeenCalled();
  });
  it('is never said for a chat judged from terminal output, nor for the time the Mac slept', () => {
    const terminal = make([msg([{ type: 'text', text: 'ok' }])], false);
    terminal.run(30 * MIN);
    expect(terminal.stuck).not.toHaveBeenCalled();
    const slept = make([msg([{ type: 'text', text: 'ok' }])]);
    slept.run(MIN);
    slept.sleep(60 * MIN);
    slept.run(9 * MIN);
    expect(slept.stuck).not.toHaveBeenCalled();
  });
});
