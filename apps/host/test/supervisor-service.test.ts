import { describe, expect, it, vi } from 'vitest';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import type { Message } from '@idx/protocol/schemas';
import { SupervisorService, type SupervisorDeps } from '../src/supervisor/supervisor-service.js';

const NOW = 50_000_000;
const loopMsgs = (): Message[] => [
  { id: 'm0', sessionId: 's1', role: 'user', ts: NOW - 5000, parts: [{ type: 'text', text: 'go' }] },
  ...[1, 2, 3, 4].map((i): Message => ({ id: `m${i}`, sessionId: 's1', role: 'assistant', ts: NOW - 4000 + i, parts: [{ type: 'tool_use', id: `t${i}`, name: 'Read', input: { p: 'a' } }] })),
];

function make(over: Partial<SupervisorDeps> = {}) {
  let now = NOW;
  const raised = vi.fn();
  let status = 'working';
  const svc = new SupervisorService({
    now: () => now, log: () => undefined, allowed: () => true,
    chats: () => [{ id: 's1', status, lastEventAt: now - 1000, who: 'Claude' }],
    messages: () => loopMsgs().map((m) => ({ ...m, ts: m.ts + (now - NOW) })),
    settings: () => ({ off: [], limits: {}, budgetUsd: null }),
    names: () => ({ project: 'P', chat: 'C' }),
    time: () => ({ agentMs: 100, waitMs: 50 }),
    raised, ...over,
  });
  return { svc, raised, advance: (ms: number) => { now += ms; }, setStatus: (s: string) => { status = s; } };
}

describe('SupervisorService', () => {
  it('lists a flagged working chat with its numbers and raises once', () => {
    const { svc, raised } = make();
    svc.tick();
    svc.tick();
    expect(raised).toHaveBeenCalledTimes(1);
    expect(raised.mock.calls[0]![0]).toMatchObject({ rule: 'loop', sessionId: 's1' });
    const l = svc.list();
    expect(l).toMatchObject({ enabled: true, watching: 1 });
    expect(l.chats[0]).toMatchObject({ projectName: 'P', chatName: 'C', stats: { agentMs: 100, waitMs: 50, repeatCalls: 4 } });
  });

  it('raises again after the flag cleared and the cooldown passed', () => {
    const { svc, raised, advance, setStatus } = make();
    svc.tick();
    setStatus('idle');
    svc.tick();
    advance(SUPERVISOR.alertCooldownMs + 1);
    setStatus('working');
    svc.tick();
    expect(raised).toHaveBeenCalledTimes(2);
  });

  it('does not raise again inside the cooldown', () => {
    const { svc, raised, setStatus, advance } = make();
    svc.tick();
    setStatus('idle');
    svc.tick();
    advance(1000);
    setStatus('working');
    svc.tick();
    expect(raised).toHaveBeenCalledTimes(1);
  });

  it('ignores chats that are not working', () => {
    const { svc, raised } = make({ chats: () => [{ id: 's1', status: 'idle', lastEventAt: 1, who: 'Claude' }] });
    svc.tick();
    expect(raised).not.toHaveBeenCalled();
    expect(svc.list()).toMatchObject({ watching: 0, chats: [] });
  });

  it('is silent and lists nothing while the Labs switch is Off', () => {
    const { svc, raised } = make({ allowed: () => false });
    svc.tick();
    expect(raised).not.toHaveBeenCalled();
    expect(svc.list()).toMatchObject({ enabled: false, chats: [] });
  });

  it('one chat failing to read does not stop the others', () => {
    const { svc } = make({
      chats: () => [{ id: 'bad', status: 'working', lastEventAt: 1, who: 'X' }, { id: 's1', status: 'working', lastEventAt: NOW - 1000, who: 'Claude' }],
      messages: (id) => { if (id === 'bad') throw new Error('boom'); return loopMsgs(); },
    });
    expect(svc.list().chats.map((c) => c.sessionId)).toEqual(['s1']);
  });

  it('a throwing alert does not break the check', () => {
    const { svc } = make({ raised: () => { throw new Error('x'); } });
    expect(() => { svc.tick(); }).not.toThrow();
  });
});
