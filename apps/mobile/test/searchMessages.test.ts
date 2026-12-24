import { describe, expect, it, jest } from '@jest/globals';
import type { Connection } from '@idx/phone-core';
import { searchMessages } from '../src/net';

const fakeConn = (answers: Record<string, () => unknown>) => ({ call: jest.fn(async (m: string) => { const f = answers[m]; if (!f) throw new Error(`no ${m}`); return f(); }) }) as unknown as Connection;

describe('searchMessages', () => {
  it('failure is reported, not thrown; an older Mac without search.status reads as ready', async () => {
    expect(await searchMessages(fakeConn({}), 'pair')).toEqual({ ok: false });
    expect(await searchMessages(fakeConn({ 'session.search': () => [] }), 'pair')).toMatchObject({ ok: true, index: 'ready' });
  });
});
