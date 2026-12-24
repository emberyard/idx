import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeSession, } from '../test/fixtures';
import { createActions } from './actions';
import { createIdxStore } from './store';

const working = () => createIdxStore('w1', {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
});
const setup = (status: 'working' | 'needs_you' | 'idle' = 'working') => {
  const store = createIdxStore('w1', { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) } });
  const host = createFakeHost();
  return { store, host, actions: createActions(host, store) };
};

describe('ticket 199: sending modes reach the host', () => {
  it("'now' mid-turn is one request with delivery 'now' (no interrupt)", async () => {
    const { host, actions } = setup('working');
    expect(await actions.send({ text: 'cut in', attachments: [], mode: 'now' })).toMatchObject({ sent: true });
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
    expect(host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'cut in', clientId: expect.any(String), attachments: [], delivery: 'now' });
  });
  it("'now' while a card waits (needs_you) is mid-turn too", async () => {
    const { host, actions } = setup('needs_you');
    await actions.send({ text: 'skip', attachments: [], mode: 'now' });
    expect(host.calls[0]!.params).toMatchObject({ delivery: 'now' });
  });
  it("'queue' while a card waits is a plain send; 'now' on an idle chat is a plain send", async () => {
    const a = setup('needs_you');
    await a.actions.send({ text: 'later', attachments: [], mode: 'queue' });
    expect(a.host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'later', clientId: expect.any(String), attachments: [] });
    const b = setup('idle');
    await b.actions.send({ text: 'hello', attachments: [], mode: 'now' });
    expect(b.host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'hello', clientId: expect.any(String), attachments: [] });
  });
  it("'redirect' is one request, so the host has the words before anything stops (ticket 1878)", async () => {
    const { host, actions } = setup('working');
    await actions.send({ text: 'stop', attachments: [], mode: 'redirect' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
    expect(host.calls[0]!.params).toMatchObject({ delivery: 'redirect' });
  });
  it('a refusal reports not-sent with the reason, so the composer gives the text back', async () => {
    const { host, actions } = setup('working');
    host.handlers['session.send'] = () => { throw new Error('the CLI refused it'); };
    expect(await actions.send({ text: 'x', attachments: [], mode: 'now' })).toMatchObject({ sent: false, error: 'the CLI refused it' });
  });
});
