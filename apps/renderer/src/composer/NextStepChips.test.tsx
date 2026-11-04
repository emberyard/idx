import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NEXT_STEPS } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { applySessionEvent } from '../store/reduce';
import { createIdxStore } from '../store/store';
import { setSimplerForTest, useLabsStore } from '../store/labs';
import { Composer } from './Composer';

// ticket 401: next-step chips. Tab in the empty box and a click put the text in the box; nothing is ever sent.
const setLab = (state: 'on' | 'off' | 'limited', projects: string[] = []): void => {
  const row = { id: NEXT_STEPS.labId, name: 'Next-step chips', what: 'w', writes: 'w', since: '0.1.60', ships: 'on' as const, limited: { kind: 'projects' as const }, state, projects, cap: null } as LabRow;
  useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' });
};
const state = (status: 'idle' | 'working', steps: string[] | null = ['run the tests', 'commit it']) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier')] })] },
  ...(steps ? { nextSteps: { s1: steps } } : {}),
});
const box = (): HTMLTextAreaElement => screen.getByRole('textbox') as HTMLTextAreaElement;

beforeEach(() => { setSimplerForTest(false); setLab('on'); });
afterEach(() => { setSimplerForTest(null); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('next-step chips: reducer', () => {
  it('stores the suggestions, replaces them, clears on an empty list and when the chat works again', () => {
    const store = createIdxStore('w1', { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } });
    const apply = (ev: Parameters<typeof applySessionEvent>[1]): void => store.setState(applySessionEvent(store.getState(), ev));
    apply({ sessionId: 's1', type: 'next_steps', suggestions: ['a'] });
    expect(store.getState().nextSteps).toEqual({ s1: ['a'] });
    apply({ sessionId: 's1', type: 'next_steps', suggestions: ['b', 'c'] });
    expect(store.getState().nextSteps).toEqual({ s1: ['b', 'c'] });
    apply({ sessionId: 's1', type: 'status', status: 'working' });
    expect(store.getState().nextSteps).toEqual({});
    apply({ sessionId: 's1', type: 'next_steps', suggestions: ['d'] });
    apply({ sessionId: 's1', type: 'next_steps', suggestions: [] });
    expect(store.getState().nextSteps).toEqual({});
  });
});

describe('next-step chips: the message box', () => {
  it('shows the chips above an empty box of an idle chat', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByRole('group', { name: NEXT_STEPS.copy.group })).toHaveTextContent('run the tests');
    expect(screen.getByRole('group', { name: NEXT_STEPS.copy.group })).toHaveTextContent('commit it');
  });

  it('Tab in the empty box puts the first chip in it, keeps focus, and sends nothing', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    box().focus();
    await user.tab();
    expect(box().value).toBe('run the tests');
    expect(box()).toHaveFocus();
    expect(client.calls.filter((c) => c.method === 'session.send')).toEqual([]);
    expect(screen.queryByTestId('next-steps')).toBeNull(); // the box has text now
  });

  it('a click puts that chip in the box and focuses it; nothing is sent', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    await user.click(screen.getByRole('button', { name: /commit it/ }));
    expect(box().value).toBe('commit it');
    expect(box()).toHaveFocus();
    expect(client.calls.filter((c) => c.method === 'session.send')).toEqual([]);
  });

  it('IDX-909: Enter right after Tab does not send; it shows a note, and a second Enter sends', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    box().focus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(client.calls.filter((c) => c.method === 'session.send')).toEqual([]);
    expect(screen.getByTestId('next-step-review')).toHaveTextContent(NEXT_STEPS.copy.reviewNote);
    await user.keyboard('{Enter}');
    expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
  });

  it('IDX-909: an edited suggestion sends on the first Enter', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    box().focus();
    await user.tab();
    await user.keyboard(' now{Enter}');
    expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
    expect(screen.queryByTestId('next-step-review')).toBeNull();
  });

  it('Hide suggestions removes them for the chat', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('idle') });
    await user.click(screen.getByRole('button', { name: NEXT_STEPS.copy.dismiss }));
    expect(screen.queryByTestId('next-steps')).toBeNull();
    expect(store.getState().nextSteps).toEqual({});
  });

  it('shows nothing while the chat works or with no suggestions; a stored Off does not hide the chips', async () => {
    const a = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.queryByTestId('next-steps')).toBeNull();
    a.unmount();
    const b = renderWithIdx(<Composer />, { state: state('idle', null) });
    expect(screen.queryByTestId('next-steps')).toBeNull();
    b.unmount();
    act(() => setLab('off'));
    const c = renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByTestId('next-steps')).toBeInTheDocument();
    box().focus();
    await c.user.tab();
    expect(box().value).toBe('run the tests');
  });

  it('a stored Limited does not hide the chips', () => {
    act(() => setLab('limited', ['other']));
    renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByTestId('next-steps')).toBeInTheDocument();
  });
});
