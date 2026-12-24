import { COMPOSER } from '#config';
import { getPreloadMock as pm } from '../test/preloadMock';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createActions } from '../store/actions';
import { loadFailedOutgoing } from '../store/outgoing';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const chat = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }), s2: makeSession({ id: 's2', projectId: 'p1', status: 'idle' }) } };
const png = () => new File(['x'], 'image.png', { type: 'image/png' });

/** Picture preparation that finishes only when the test says so. */
function slowPrepare() {
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const real = vi.mocked(pm().prepareAttachments).getMockImplementation()!;
  vi.mocked(pm().prepareAttachments).mockImplementation(async (paths) => { await gate; return real(paths); });
  return () => act(async () => { finish(); await gate; });
}

describe('ticket 1925: a message being sent survives a quit', () => {
  it('a sending message is stored, comes back as not sent, and Retry uses the same id', async () => {
    const store = createIdxStore('w25', chat);
    const host = createFakeHost();
    host.handlers['session.send'] = () => new Promise(() => undefined);
    void createActions(host, store).send({ text: 'keep me', attachments: [], mode: 'send' });
    await waitFor(() => expect(host.calls.some((c) => c.method === 'session.send')).toBe(true));
    const sentId = (host.calls.find((c) => c.method === 'session.send')!.params as { clientId: string }).clientId;

    const after = createIdxStore('w25', chat);
    const next = createFakeHost();
    next.handlers['session.send'] = () => undefined;
    const actions = createActions(next, after);
    expect(after.getState().outgoing.s1).toMatchObject([{ text: 'keep me', state: 'failed', id: sentId }]);
    expect(next.calls.some((c) => c.method === 'session.send')).toBe(false); // nothing goes on its own
    await actions.retryOutgoing('s1', sentId);
    expect(next.calls.find((c) => c.method === 'session.send')!.params).toMatchObject({ clientId: sentId });
    expect(loadFailedOutgoing('w25')).toEqual({});
  });

  it('the chat a first message asks for carries that message id, so asking again cannot make a second chat', async () => {
    const store = createIdxStore('w26', { activeProjectId: 'p1', profiles: [], draft: { ...createIdxStore('w0').getState().draft, profileId: 'personal' } });
    const host = createFakeHost();
    host.handlers['session.create'] = () => makeSession({ id: 'new1', projectId: 'p1' });
    host.handlers['session.send'] = () => undefined;
    await createActions(host, store).send({ text: 'first', attachments: [], mode: 'send' });
    const of = (m: string) => (host.calls.find((c) => c.method === m)!.params as { clientId: string }).clientId;
    expect(of('session.create')).toBe(of('session.send'));
  });
});

describe('ticket 1925: Enter while a picture is being prepared', () => {
  it('sends once, with the picture', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: chat });
    const finish = slowPrepare();
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, { clipboardData: { files: [png()], types: ['Files'] } });
    await user.type(box, 'look{Enter}{Enter}');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(box).toHaveValue('look');
    await finish();
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'session.send')!.params).toMatchObject({ sessionId: 's1', text: 'look', attachments: [{ kind: 'image' }] });
  });

  it('after switching chats the picture stays with the chat it was added to, and nothing is sent', async () => {
    const { client, store } = renderWithIdx(<Composer />, { state: chat });
    const finish = slowPrepare();
    fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), { clipboardData: { files: [png()], types: ['Files'] } });
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await finish();
    expect(screen.queryByRole('img', { name: /\.png$/ })).toBeNull();
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(await screen.findByRole('img', { name: /\.png$/ })).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });
});

describe('ticket 1925: a stuck file', () => {
  it('holds only its own chat, then keeps the message with the reason and Send without it', async () => {
    const { client, store } = renderWithIdx(<Composer />, { state: chat });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      slowPrepare();
      const box = () => screen.getByRole('textbox', { name: 'Message' });
      const sends = () => client.calls.filter((c) => c.method === 'session.send').map((c) => c.params as { sessionId: string; attachments: unknown[] });
      fireEvent.paste(box(), { clipboardData: { files: [png()], types: ['Files'] } });
      fireEvent.change(box(), { target: { value: 'look' } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
      fireEvent.change(box(), { target: { value: 'other chat' } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      await waitFor(() => expect(sends()).toMatchObject([{ sessionId: 's2' }]));
      act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
      expect(box()).toHaveValue('look');
      fireEvent.keyDown(box(), { key: 'Enter' });
      await act(() => vi.advanceTimersByTimeAsync(COMPOSER.attachWaitMs + 100));
      expect(sends()).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: COMPOSER.sendWithoutIt }));
      await waitFor(() => expect(sends()).toMatchObject([{ sessionId: 's2' }, { sessionId: 's1', attachments: [] }]));
    } finally { vi.useRealTimers(); }
  });
});

describe('ticket 1925: the box keeps what was not delivered', () => {
  it('a typo of a command is held once, then sent as typed', async () => {
    const client = createFakeHost();
    client.handlers['session.commands'] = () => [{ name: 'compact', description: '' }];
    client.handlers['session.send'] = () => undefined;
    const { user } = renderWithIdx(<Composer />, { client, state: chat });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/compac');
    await user.keyboard('{Escape}{Enter}');
    expect(screen.getByTestId('unknown-command')).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ text: '/compac' }));
  });

  it('a command typed in full goes with one Enter', async () => {
    const client = createFakeHost();
    client.handlers['session.commands'] = () => [{ name: 'compact', description: '' }];
    client.handlers['session.send'] = () => undefined;
    const { user } = renderWithIdx(<Composer />, { client, state: chat });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/compact');
    await screen.findByRole('option', { name: /compact/ });
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ text: '/compact' }));
  });
});
