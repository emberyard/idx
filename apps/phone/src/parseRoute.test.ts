import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { parseRoute } from './app';
import { OPEN_MESSAGE, routeFromMessage } from './sw-logic';

describe('parseRoute', () => {
  it('does not throw on a stray % and falls back to home', () => {
    for (const hash of ['#/c/%', '#/p/%', '#/new-chat/%', '#/c/%/changes/%']) {
      expect(() => parseRoute(hash)).not.toThrow();
      expect(parseRoute(hash)).toEqual({ name: 'home' });
    }
  });

  it('still decodes a real escape, including a chat id with a space', () => {
    expect(parseRoute('#/c/%20')).toEqual({ name: 'chat', id: ' ' });
    expect(parseRoute('#/p/%20')).toEqual({ name: 'project', id: ' ' });
    expect(parseRoute('#/new-chat/%20')).toEqual({ name: 'new-chat', projectId: ' ' });
    expect(parseRoute('#/c/a%20b/changes/s%2F1')).toEqual({ name: 'changes', id: 'a b', summaryId: 's/1' });
    expect(parseRoute(routeFromMessage({ type: OPEN_MESSAGE, url: PHONE_REMOTE.push.chatUrl('s 1') })!)).toEqual({ name: 'chat', id: 's 1' });
  });
});
