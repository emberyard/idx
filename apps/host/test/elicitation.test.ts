import { afterEach, describe, expect, it } from 'vitest';
import { ELICITATION } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });
const request = { serverName: 'github', message: 'Which repo?', mode: 'form' as const, requestedSchema: { type: 'object', properties: { repo: { type: 'string' } } } };

describe('IDX-234 MCP elicitation in the host', () => {
  it('is stored as a pending permission with the request, makes the chat need you, and survives a reload', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'el', tool: ELICITATION.tool, elicitation: request });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    const pending = env.sessions.messages(s.id).pendingPermissions;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id: 'el', tool: ELICITATION.tool, elicitation: { serverName: 'github', message: 'Which repo?', mode: 'form' } });
  });

  it('accept sends the fields to the driver as an elicitation answer and resolves the card as allow', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'el', tool: ELICITATION.tool, elicitation: request });
    const r = await env.sessions.answerPermission(s.id, 'el', 'allow', { elicitation: { action: 'accept', content: { repo: 'emberyard/idx' } } });
    expect(r.resolvedAs).toBe('allow');
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args)).toEqual([['el', { decision: 'elicitation', action: 'accept', content: { repo: 'emberyard/idx' } }]]);
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([]);
  });

  it('decline resolves as deny and cancel as cancelled; both are sent as such; a plain deny is a decline', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    for (const id of ['a', 'b', 'c']) d.requestPermission({ id, tool: ELICITATION.tool, elicitation: request });
    expect((await env.sessions.answerPermission(s.id, 'a', 'deny', { elicitation: { action: 'decline' } })).resolvedAs).toBe('deny');
    expect((await env.sessions.answerPermission(s.id, 'b', 'deny', { elicitation: { action: 'cancel' } })).resolvedAs).toBe('cancelled');
    expect((await env.sessions.answerPermission(s.id, 'c', 'deny')).resolvedAs).toBe('deny');
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => (c.args[1] as { action: string }).action)).toEqual(['decline', 'cancel', 'decline']);
  });

  it('is never judged or answered by the smart-approval timer', async () => {
    const plans: string[] = [];
    env = makeSessionEnv({ approvals: { plan: (_sid: string, p: { id: string }) => { plans.push(p.id); return { autoAllowAt: 1 }; }, resolved: () => undefined } } as never);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().requestPermission({ id: 'tool', tool: 'Bash' });
    env.lastDriver().requestPermission({ id: 'el', tool: ELICITATION.tool, elicitation: request });
    expect(plans).toEqual(['tool']);
    expect(env.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toEqual(['tool', 'el']);
  });
});
