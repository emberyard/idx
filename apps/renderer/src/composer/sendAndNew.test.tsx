import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SEND_AND_NEW } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { Composer } from './Composer';

/** ticket 1879: ⇧⌘↵ sends and at once opens a fresh New chat draft in the same project. */

const chat = { id: 's1', projectId: 'p1', title: 'First', providerSessionId: 'x' };
const state = () => ({
  activeProjectId: 'p1', view: 'chat' as const,
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' as string | null },
  sessions: { s1: makeSession(chat) },
});
const press = (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter', metaKey: true, shiftKey: true });
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const sends = (calls: { method: string; params?: unknown }[]) => calls.filter((c) => c.method === 'session.send').map((c) => c.params as { sessionId: string; text: string });
beforeEach(() => { useToasts.setState({ items: [] }); });

describe('send and move on', () => {
  it('sends to the chat and leaves a fresh draft of the same project in front at once', async () => {
    const { user, client, store } = renderWithIdx(<Composer />, { state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'go on');
    press(box);
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(store.getState().activeProjectId).toBe('p1');
    await flush();
    expect(sends(client.calls)).toEqual([expect.objectContaining({ sessionId: 's1', text: 'go on' })]);
    expect(box).toHaveValue('');
  });

  it('a failed send keeps its bubble in its own chat and says so where the person now is', async () => {
    const client = createFakeHost({ 'session.send': () => { throw new Error('the host said no'); } });
    const { user, store } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'keep me');
    press(box);
    await flush();
    expect(store.getState().outgoing.s1).toEqual([expect.objectContaining({ text: 'keep me', state: 'failed' })]);
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(box).toHaveValue('');
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([SEND_AND_NEW.notSent('First')]);
  });

  it('from a New chat draft: the chat is made behind, the next draft stays in front and shows no bubble of it', async () => {
    let made!: (s: unknown) => void;
    const client = createFakeHost({ 'session.create': () => new Promise((r) => { made = r as (s: unknown) => void; }) });
    const { user, store } = renderWithIdx(<Composer />, { client, state: { ...state(), activeSessionByProject: { p1: null }, sessions: {} } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'first words');
    press(box);
    await flush();
    expect(store.getState().outgoing.p1).toBeUndefined();
    await user.type(box, 'the next one');
    await act(async () => { made(makeSession({ id: 'new', projectId: 'p1' })); });
    await flush();
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(sends(client.calls)).toEqual([expect.objectContaining({ sessionId: 'new', text: 'first words' })]);
    expect(box).toHaveValue('the next one');
  });

  it('a draft that never becomes a chat gives its words back to the box, after what was typed since', async () => {
    let fail!: (e: Error) => void;
    const client = createFakeHost({ 'session.create': () => new Promise((_r, j) => { fail = j; }) });
    const { user, store } = renderWithIdx(<Composer />, { client, state: { ...state(), activeSessionByProject: { p1: null }, sessions: {} } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'lost words');
    press(box);
    await flush();
    await user.type(box, 'newer');
    await act(async () => { fail(new Error('no such folder')); });
    await flush();
    expect(box).toHaveValue('newer\n\nlost words');
    expect(store.getState().outgoing).toEqual({});
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([SEND_AND_NEW.notStarted]);
  });

  it('an empty box does not move', async () => {
    const { client, store } = renderWithIdx(<Composer />, { state: state() });
    press(screen.getByRole('textbox', { name: 'Message' }));
    await flush();
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
    expect(sends(client.calls)).toEqual([]);
  });
});
