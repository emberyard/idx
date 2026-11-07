import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildTimeline } from './timeline';
import { Transcript } from './Transcript';

const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('refactor the parser')] });
const work = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] });
const cliNote = makeMessage({ id: 'u2', sessionId: 's1', role: 'user', ts: 3, parts: [textPart('[Request interrupted by user]')] });
const ours = makeMessage({ id: 'stopped:1', sessionId: 's1', role: 'system', ts: 4, parts: [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }] });
const base = (messages: ReturnType<typeof makeMessage>[], status = 'idle') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: status as 'idle' }) }, messages: { s1: messages },
});

describe('IDX-221: "Stopped by you"', () => {
  it('the CLI note becomes a stopped row, never a user bubble; IDX\'s own row plus the CLI note are one row', () => {
    const t = buildTimeline([prompt, work, cliNote], false);
    expect(t.map((i) => i.kind)).toEqual(['user', 'work', 'notice']);
    expect(t.at(-1)).toMatchObject({ part: { kind: 'stopped' } });
    expect(buildTimeline([prompt, work, ours, cliNote], false).filter((i) => i.kind === 'notice')).toHaveLength(1);
  });
  it('shows the quiet row without the raw text, keeps the tool step, and Continue / Retry act in the same session', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, cliNote]) });
    expect(screen.getByText('Stopped by you')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveAttribute('data-settle');
    expect(screen.queryByText(/Request interrupted/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'Continue', attachments: [] } });
    await user.click(screen.getByRole('button', { name: 'Retry last prompt' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'refactor the parser', attachments: [] } });
  });
  it('no buttons once anything came after the stop, or while a turn runs', () => {
    const later = makeMessage({ id: 'u9', sessionId: 's1', role: 'user', ts: 9, parts: [textPart('next thing')] });
    const a = renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, ours, later]) });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('Everything done so far is kept above.')).toBeNull();
    a.unmount();
    const b = renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, ours], 'working') });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    b.unmount();
    renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, ours]) });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.queryByText('Everything done so far is kept above.')).toBeNull();
    expect(screen.getByText('Stopped by you')).toHaveAttribute('title', 'Everything done so far is kept above.');
    act(() => undefined);
  });
  it('Option-Return continues while the stop can still be acted on, and does nothing once a later message exists', () => {
    const { client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, ours]) });
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true })); });
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'Continue', attachments: [] } });
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-keyshortcuts', 'Alt+Enter');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    const before = client.calls.length;
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true })); });
    expect(client.calls.length).toBe(before);
    dialog.remove();
  });
  it('keeps Continue when the only later message is which files changed', () => {
    const files = makeMessage({ id: 'f1', sessionId: 's1', role: 'system', ts: 5, parts: [{ type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 0 }] }] });
    renderWithIdx(<Transcript sessionId="s1" />, { state: base([prompt, work, ours, files]) });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });
});
