import { describe, expect, it } from 'vitest';
import type { Message, Profile, Session } from '@idx/protocol/schemas';
import { accountsFor, needsYou, runDidWork } from '../src/index.ts';

const msg = (role: 'user' | 'assistant', text: string): Message => ({ id: `${role}-${text}`, sessionId: 's', role, ts: 1, parts: [{ type: 'text', text }] }) as Message;

describe('ticket 1929', () => {
  it('a failed run offers the whole message again only when nothing was done with it', () => {
    expect(runDidWork([msg('user', 'do it'), msg('assistant', 'API Error: 500 {}')])).toBe(false);
    expect(runDidWork([msg('user', 'do it'), msg('assistant', 'I edited the file')])).toBe(true);
    // The prompt is older than the page the phone holds: a long turn.
    expect(runDidWork([msg('assistant', 'still going')])).toBe(true);
  });

  it('a silent working chat is listed under Needs you until it says something', () => {
    const session = { id: 's', projectId: 'p', kind: 'claude', status: 'working', archived: false, lastEventAt: 100 } as unknown as Session;
    const state = { sessions: { s: session }, attention: [], projects: [], snoozes: [] };
    const silent = new Map([['s', 100]]);
    expect(needsYou(state, { silent }).map((r) => r.why)).toEqual(['quiet']);
    expect(needsYou({ ...state, sessions: { s: { ...session, lastEventAt: 200 } } }, { silent })).toEqual([]);
    expect(needsYou({ ...state, sessions: { s: { ...session, status: 'idle' } } }, { silent })).toEqual([]);
  });

  it('a billed account is offered only when there is no other', () => {
    const p = (id: string, metered: boolean): Profile => ({ id, label: id, provider: 'claude', env: {}, metered }) as Profile;
    expect(accountsFor([p('key', true), p('plan', false)], 'claude').map((x) => x.id)).toEqual(['plan']);
    expect(accountsFor([p('key', true)], 'claude').map((x) => x.id)).toEqual(['key']);
  });
});
