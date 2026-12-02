import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';

const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('refactor the parser')] });
const work = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] });
const marker = makeMessage({ id: 'restarted:1', sessionId: 's1', role: 'system', ts: 4, parts: [{ type: 'notice', kind: 'restarted', title: 'Interrupted by restart' }] });
const base = (was: 'working' | 'waiting' | null, messages = [prompt, work, marker]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', ...(was ? { restartInterrupt: { at: 4, was } } : {}) }) }, messages: { s1: messages },
});

describe('ticket 422: "Interrupted by restart"', () => {
  it('a working chat shows the quiet row with Continue and Dismiss; Continue calls the host once (the host sends the note)', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base('working') });
    expect(screen.getByText(/^Interrupted by restart\. IDX restarted while this chat was running\.$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' }).getAttribute('data-variant')).toBe('primary');
    expect(screen.getByRole('button', { name: 'Dismiss' }).getAttribute('data-variant')).toBe('quiet');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(client.calls.filter((c) => c.method === 'session.continueAfterRestart')).toEqual([{ method: 'session.continueAfterRestart', params: { sessionId: 's1' } }]);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false); // the renderer never sends the note itself
  });
  it('Dismiss only drops the mark', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base('working') });
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.dismissRestart', params: { sessionId: 's1' } });
  });
  it('while its request is still open the row has no Continue: the request is asked again, nothing is answered for you', () => {
    const open = { id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf x' }, ts: 3 };
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base('waiting'), permissions: { s1: [open] } } });
    expect(screen.queryByText('Interrupted by restart')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });
  it('once the resume has closed the request there is nothing to answer: Continue is offered', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: base('waiting') });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });
  it('no buttons once the mark is gone or anything came after the row', () => {
    const later = makeMessage({ id: 'u9', sessionId: 's1', role: 'user', ts: 9, parts: [textPart('next thing')] });
    const a = renderWithIdx(<Transcript sessionId="s1" />, { state: base(null) });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    a.unmount();
    renderWithIdx(<Transcript sessionId="s1" />, { state: base('working', [prompt, work, marker, later]) });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });
  it('IDX-1605: says what happens next: carrying on by itself, or held with the reason and Continue', () => {
    const a = renderWithIdx(<Transcript sessionId="s1" />, { state: base('working') });
    expect(screen.getByText('Carrying on by itself.')).toBeInTheDocument();
    a.unmount();
    const held = base('working');
    held.sessions.s1 = makeSession({ id: 's1', projectId: 'p1', status: 'idle', restartInterrupt: { at: 4, was: 'working', held: 'off' } });
    renderWithIdx(<Transcript sessionId="s1" />, { state: held });
    expect(screen.queryByText('Carrying on by itself.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });
});
