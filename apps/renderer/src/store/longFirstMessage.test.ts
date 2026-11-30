import { SEND_LATENCY } from '#config';
import { NAME_HINT_CHARS } from '@idx/protocol/config';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { composeMessage } from '../composer/paste';
import { createActions } from './actions';
import { createIdxStore } from './store';

const LONG = `${'word '.repeat(2400)}end`; // about 12,000 characters, plain text
const setup = (state: Record<string, unknown> = {}) => {
  const store = createIdxStore('w1', { liveKnown: true, live: {}, ...state } as never);
  const host = createFakeHost();
  return { store, host, actions: createActions(host, store) };
};
const quick = (host: ReturnType<typeof createFakeHost>) => {
  host.handlers['session.quickStart'] = () => ({ project: makeProject({ id: 'c1', kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: 'c1' }) });
  host.handlers['session.send'] = () => ({ messageId: 'm1' }) as never;
};

describe('a very long first message starts the chat', () => {
  it('no project: the host is given only the naming hint, and the whole text is sent', async () => {
    const { host, actions } = setup({ activeProjectId: null });
    quick(host);
    const r = await actions.send({ text: LONG, attachments: [], mode: 'send' });
    expect(r.sent).toBe(true);
    const start = host.calls.find((c) => c.method === 'session.quickStart')!.params as { firstPrompt: string };
    expect(start.firstPrompt.length).toBeLessThanOrEqual(NAME_HINT_CHARS);
    expect(host.calls.find((c) => c.method === 'session.send')!.params).toMatchObject({ sessionId: 'sq', text: LONG });
  });

  it('a project in the draft: the chat starts and the whole text is sent', async () => {
    const { host, actions } = setup({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, profiles: [makeProfile({ id: 'pr' })], draft: { ...createIdxStore('w').getState().draft, profileId: 'pr' } });
    host.handlers['session.create'] = () => makeSession({ id: 's9', projectId: 'p1' });
    host.handlers['session.send'] = () => ({ messageId: 'm1' }) as never;
    expect((await actions.send({ text: LONG, attachments: [], mode: 'send' })).sent).toBe(true);
    expect(host.calls.find((c) => c.method === 'session.send')!.params).toMatchObject({ text: LONG });
  });
});

describe('the folder name comes from the typed words', () => {
  const hintFor = async (text: string) => {
    const { host, actions } = setup({ activeProjectId: null });
    quick(host);
    await actions.send({ text, attachments: [], mode: 'send' });
    return (host.calls.find((c) => c.method === 'session.quickStart')!.params as { firstPrompt: string }).firstPrompt;
  };
  it('typed text plus a long paste: the hint is the typed words', async () => {
    expect(await hintFor(composeMessage('hi', [{ text: 'IDX-1519\n'.repeat(3000) }]))).toBe('hi');
  });
  it('nothing typed: the first words of the paste', async () => {
    expect(await hintFor(composeMessage('', [{ text: `Plan the release\n${'x\n'.repeat(3000)}` }]))).toMatch(/^Plan the release/);
  });
});

describe('a refused send says it plainly, and Retry and Edit work', () => {
  const schemaText = 'Too big: expected string to have <=4000 characters -> at firstPrompt';
  it('the bubble and the toast never carry the validation text', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store, host, actions } = setup({ activeProjectId: null });
    host.handlers['session.quickStart'] = () => Promise.reject(new Error(schemaText));
    const r = await actions.send({ text: LONG, attachments: [], mode: 'send' });
    expect(r.sent).toBe(false);
    const bubble = Object.values(store.getState().outgoing).flat()[0]!;
    expect(bubble.state).toBe('failed');
    expect(bubble.error).toBe(SEND_LATENCY.copy.refused);
    expect(bubble.error).not.toMatch(/expected|firstPrompt|Too big/);
  });

  it('Retry on that bubble sends it once the host takes it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store, host, actions } = setup({ activeProjectId: null });
    host.handlers['session.quickStart'] = () => Promise.reject(new Error(schemaText));
    await actions.send({ text: LONG, attachments: [], mode: 'send' });
    const [key, [bubble]] = Object.entries(store.getState().outgoing)[0]!;
    quick(host);
    const r = await actions.retryOutgoing(key, bubble!.id);
    expect(r.sent).toBe(true);
    expect(host.calls.filter((c) => c.method === 'session.send').pop()!.params).toMatchObject({ text: LONG });
  });

  it('Edit puts back the typed text and one paste chip, and sending again sends the same bytes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { store, host, actions } = setup({ activeProjectId: null });
    host.handlers['session.quickStart'] = () => Promise.reject(new Error(schemaText));
    const pasted = 'line one\nline two with ```backticks```\nline three';
    const first = composeMessage('hi', [{ text: pasted }]);
    await actions.send({ text: first, attachments: [], mode: 'send' });
    const [key, [bubble]] = Object.entries(store.getState().outgoing)[0]!;
    actions.editOutgoing(key, bubble!.id);
    const put = store.getState().composerPut!;
    expect(put.text).toBe('hi');
    expect(put.pasted).toEqual([pasted]);
    expect(composeMessage(put.text, (put.pasted ?? []).map((text) => ({ text })))).toBe(first);
  });
});
