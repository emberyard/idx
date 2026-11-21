import type { OnElicitation } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { ELICITATION } from '@idx/protocol/config';
import type { DriverPermission } from '@idx/protocol/driver';
import { PermissionBroker } from '../src/permissions.js';
import { buildQueryOptions } from '../src/options.js';

type Opts = Parameters<OnElicitation>[1];
const mk = (over: Partial<Opts> = {}, signal = new AbortController().signal): Opts => ({ signal, requestId: 'el_1', ...over });
const form = { serverName: 'github', message: 'Which repo?', mode: 'form' as const, requestedSchema: { type: 'object', properties: { repo: { type: 'string' }, draft: { type: 'boolean' } }, required: ['repo'] } };
const setup = () => {
  const requests: DriverPermission[] = [];
  const resolved: string[] = [];
  const broker = new PermissionBroker('s', { onRequest: (p) => requests.push(p), onResolved: (_id, r) => resolved.push(r) });
  return { broker, requests, resolved };
};

describe('IDX-234 MCP elicitation (SDK onElicitation)', () => {
  it('waits as a pending permission carrying the request; nothing answers it but the user', async () => {
    const { broker, requests } = setup();
    let settled = false;
    const p = broker.onElicitation(form, mk()).then((r) => { settled = true; return r; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    expect(broker.pendingCount).toBe(1);
    expect(requests[0]).toMatchObject({ id: 'el_1', tool: ELICITATION.tool, allowAlways: false, elicitation: { serverName: 'github', mode: 'form', message: 'Which repo?', propertyOrder: ['repo', 'draft'] } });
    broker.answer('el_1', { decision: 'elicitation', action: 'accept', content: { repo: 'emberyard/idx', draft: true } });
    await expect(p).resolves.toEqual({ action: 'accept', content: { repo: 'emberyard/idx', draft: true } });
  });

  it('decline and cancel are answered as such, and resolve the card as deny / cancelled', async () => {
    const a = setup();
    const d = a.broker.onElicitation(form, mk());
    a.broker.answer('el_1', { decision: 'elicitation', action: 'decline' });
    await expect(d).resolves.toEqual({ action: 'decline' });
    const b = setup();
    const c = b.broker.onElicitation(form, mk());
    b.broker.answer('el_1', { decision: 'elicitation', action: 'cancel' });
    await expect(c).resolves.toEqual({ action: 'cancel' });
    expect([a.resolved, b.resolved]).toEqual([['deny'], ['cancelled']]);
  });

  it('URL mode carries the url and id; an abort (the CLI withdrew it) and cancelAll cancel it', async () => {
    const { broker, requests, resolved } = setup();
    const ac = new AbortController();
    const p = broker.onElicitation({ serverName: 'figma', message: 'Sign in', mode: 'url', url: 'https://example.com/auth', elicitationId: 'eid' }, mk({}, ac.signal));
    expect(requests[0]?.elicitation).toMatchObject({ mode: 'url', url: 'https://example.com/auth', elicitationId: 'eid' });
    ac.abort();
    await expect(p).resolves.toEqual({ action: 'cancel' });
    const q = broker.onElicitation(form, mk({ requestId: 'el_2' }));
    broker.cancelAll('session ended');
    await expect(q).resolves.toEqual({ action: 'cancel' });
    expect(resolved).toEqual(['cancelled', 'cancelled']);
  });

  it('an already-aborted elicitation cancels immediately', async () => {
    const { broker, resolved } = setup();
    const ac = new AbortController();
    ac.abort();
    const p = broker.onElicitation(form, mk({}, ac.signal));
    const result = await Promise.race([
      p,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('hung')), 200)),
    ]);
    expect(result).toEqual({ action: 'cancel' });
    expect(broker.pendingCount).toBe(0);
    expect(resolved).toEqual(['cancelled']);
  });

  it('an approval answer on an elicitation never accepts it', async () => {
    const { broker } = setup();
    const p = broker.onElicitation(form, mk());
    broker.answer('el_1', { decision: 'allow' });
    await expect(p).resolves.toEqual({ action: 'cancel' });
  });

  it('the query options pass the handler (without it the SDK declines every request itself)', () => {
    const { broker } = setup();
    const o = buildQueryOptions({ cwd: '/x', claudeExecutable: undefined, baseEnv: {}, mode: 'ask', canUseTool: broker.canUseTool, onElicitation: broker.onElicitation } as never);
    expect(o.onElicitation).toBe(broker.onElicitation);
  });
});
