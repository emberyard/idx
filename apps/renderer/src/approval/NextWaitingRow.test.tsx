import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAttention, makePermission, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { markAnsweredHere } from '../store/answeredHere';
import { NextWaitingRow } from './NextWaitingRow';
import { clipEverything, tipOf } from '../test/tooltip';

const waiting = (id: string, title: string) => makeSession({ id, title, status: 'needs_you' });
const state = (n: number) => ({
  sessions: { s1: makeSession({ id: 's1', title: 'This one', status: 'working' }), ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`w${i}`, waiting(`w${i}`, `Waiting ${i}`)])) },
  attention: Array.from({ length: n }, (_, i) => makeAttention({ sessionId: `w${i}`, since: 1000 + i })),
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Next waiting row (after the last request is answered)', () => {
  it('is not shown just because other chats wait', () => {
    renderWithIdx(<NextWaitingRow sessionId="s1" />, { state: state(2) });
    expect(screen.queryByTestId('next-waiting')).toBeNull();
  });
  it('the line the row clips shows the whole line in the kit tooltip (ticket 1191)', () => {
    const undo = clipEverything();
    try {
      const perm = makePermission({ id: 'a', sessionId: 's1' });
      const { store } = renderWithIdx(<NextWaitingRow sessionId="s1" />, { state: { ...state(3), permissions: { s1: [perm] } } });
      act(() => { markAnsweredHere('a'); store.setState({ permissions: {} }); });
      expect(tipOf(screen.getByTestId('next-waiting').querySelector('[data-kit=truncate]')!)).toBe('Next: Waiting 0');
    } finally { undo(); }
  });
  it('appears once this chat\'s last request is answered: names the next chat, how many more, and an Open button', () => {
    const perm = makePermission({ id: 'a', sessionId: 's1' });
    const { store } = renderWithIdx(<NextWaitingRow sessionId="s1" />, { state: { ...state(3), permissions: { s1: [perm] } } });
    expect(screen.queryByTestId('next-waiting')).toBeNull();
    act(() => { markAnsweredHere('a'); store.setState({ permissions: {} }); });
    expect(screen.getByTestId('next-waiting')).toHaveTextContent('Next: Waiting 0');
    const line = screen.getByTestId('next-waiting').querySelector('[data-kit=truncate]')!;
    expect(line).not.toHaveAttribute('title');
    expect(line).toHaveTextContent('Next: Waiting 0');
    expect(screen.getByTestId('next-waiting-more')).toHaveTextContent('+2 more');
    expect(screen.getByTestId('next-waiting-open')).toBeInTheDocument();
  });
  it('never opens by itself; only the Open button does', () => {
    const perm = makePermission({ id: 'a', sessionId: 's1' });
    const { store } = renderWithIdx(<NextWaitingRow sessionId="s1" />, { state: { ...state(1), permissions: { s1: [perm] }, activeProjectId: 'p1' } });
    const before = store.getState().activeSessionByProject;
    act(() => { markAnsweredHere('a'); store.setState({ permissions: {} }); });
    expect(store.getState().activeSessionByProject).toEqual(before);
    expect(screen.getByTestId('next-waiting')).toBeInTheDocument();
  });
  it('is absent when nothing else waits', () => {
    const perm = makePermission({ id: 'a', sessionId: 's1' });
    const { store } = renderWithIdx(<NextWaitingRow sessionId="s1" />, { state: { ...state(0), permissions: { s1: [perm] } } });
    act(() => { markAnsweredHere('a'); store.setState({ permissions: {} }); });
    expect(screen.queryByTestId('next-waiting')).toBeNull();
  });
});
