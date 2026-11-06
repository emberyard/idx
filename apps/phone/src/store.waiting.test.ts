import { beforeEach, describe, expect, it } from 'vitest';
import type { Permission, SessionEvent } from '@idx/protocol/schemas';
import { onSessionEvent, setChat, setHome, usePhone, type Lists } from './store';

function perm(id: string, ts: number, resolvedAs?: Permission['resolvedAs']): Permission {
  return { id, sessionId: 's', tool: 'Bash', input: {}, ts, ...(resolvedAs ? { resolvedAs } : {}) };
}

function event(p: Permission): SessionEvent {
  return { type: 'permission', permission: p };
}

beforeEach(() => {
  usePhone.setState({
    projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {},
    waiting: {}, loadedAt: null, fromCache: false,
  });
  window.localStorage.clear();
});

describe('phone waiting requests', () => {
  it('keeps the next request when one in the same chat is answered', () => {
    const older = perm('a', 1);
    const newer = perm('b', 2);
    setChat('s', [], [older, newer]);
    onSessionEvent('s', event(newer));
    expect(usePhone.getState().waiting.s?.id).toBe('a');
    onSessionEvent('s', event({ ...newer, resolvedAs: 'allow' }));
    expect(usePhone.getState().waiting.s?.id).toBe('a');
    onSessionEvent('s', event({ ...older, resolvedAs: 'deny' }));
    expect(usePhone.getState().waiting.s).toBeUndefined();
  });

  it('drops a request the Mac is no longer waiting on when the lists arrive', () => {
    setChat('s', [], [perm('a', 1)]);
    onSessionEvent('s', event(perm('a', 1)));
    expect(usePhone.getState().waiting.s?.id).toBe('a');
    setHome({ projects: [], sessions: [], attention: [], profiles: [] } as Lists);
    expect(usePhone.getState().waiting.s).toBeUndefined();
  });
});
