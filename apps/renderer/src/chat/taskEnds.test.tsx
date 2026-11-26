import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { TASK_END_ROWS } from '#config';
import { NoticeRow } from './AgentActivity';
import { buildTimeline, type NoticePart } from './timeline';
import { groupTitle, taskEnd } from './taskEnds';
import type { Message } from '../host/rpc';

// ticket 1495: hand-written shapes of what the Claude adapter stores after a restart (activity.ts #taskNotification: title
// `Background task ${verb}`, detail = the CLI's summary; Claude Code 2.1.332 writes `${label} didn't finish before the previous session ended`).
const names = ['IDX-1477 secret value leak', 'IDX-1420 security follow-ups', 'Jira and handoff tracking sync', 'Open-source pre-flip prep', 'Side panel review', 'Release worker', 'Docs sweep'];
const stopped = (name: string, i: number): NoticePart => ({ type: 'notice', kind: 'task_done', taskId: `a${i}`, title: 'Background task stopped', tone: 'info', detail: `Background agent "${name}" didn't finish before the previous session ended` });
const msg = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's1', role, parts, ts } as Message);

function thread(): Message[] {
  return [
    msg('u1', 'user', [{ type: 'text', text: 'carry on' }], 1),
    msg('a1', 'assistant', [{ type: 'text', text: 'Resuming.' }], 2),
    ...names.map((n, i) => msg(`n${i}`, 'system', [stopped(n, i)], 3 + i)),
    msg('u2', 'user', [{ type: 'text', text: 'next' }], 20),
  ];
}

describe('ticket 1495: background task ends', () => {
  it('seven stopped workers are ONE row in the thread, not seven', () => {
    const items = buildTimeline(thread(), false);
    const ends = items.filter((i) => i.kind === 'notice' && i.part.kind === 'task_done');
    expect(ends).toHaveLength(1);
    expect(ends[0]!.kind === 'notice' && ends[0]!.group).toHaveLength(7);
  });

  it('reads how each ended and its name from the CLI note; a reply never joins a group', () => {
    expect(taskEnd(stopped('A worker', 0))).toEqual({ verb: 'stopped', name: 'A worker', agent: true, orphan: true, generic: true });
    expect(taskEnd({ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'Background command "Sleep 4 seconds then echo BGX" completed (exit code 0)' }).verb).toBe('finished');
    expect(groupTitle(names.map(stopped))).toBe('7 background agents stopped when the chat restarted');
    const reply = msg('r', 'system', [{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'x'.repeat(200) }], 30);
    const items = buildTimeline([...thread().slice(0, 3), reply], false);
    expect(items.filter((i) => i.kind === 'notice' && i.part.kind === 'task_done').every((i) => i.kind === 'notice' && !i.group)).toBe(true);
  });

  it('the group row says what happened with names and a stop icon; open, it lists each worker', () => {
    const parts = names.map(stopped);
    const renderResult = renderWithIdx(<NoticeRow id="g1" part={parts[0]!} group={parts} sessionId="s1" />);
    const { container } = renderResult;
    const head = screen.getByRole('button', { name: /7 background agents stopped when the chat restarted/ });
    expect(container.querySelector('[data-task-end-names]')!.textContent).toBe('· IDX-1477 secret value leak, IDX-1420 security follow-ups, Jira and handoff tracking sync +4 more');
    expect(container.querySelector('.lucide-circle-check')).toBeNull();
    fireEvent.click(head);
    expect(container.querySelectorAll('[data-task-end]')).toHaveLength(7);
    // Resume puts the request in the message box; it never sends.
    const { store } = renderResult;
    fireEvent.click(container.querySelector('[data-task-ends-resume]')!);
    expect(store.getState().composerInsert?.text).toBe(TASK_END_ROWS.resumeText(names));
    expect(screen.getByText('Stopped: Docs sweep')).toBeInTheDocument();
  });

  it('a single folded task end is named and never reads as done when it stopped', () => {
    const { container } = renderWithIdx(<NoticeRow id="s1" part={stopped('Docs sweep', 9)} />);
    expect(screen.getByRole('button', { name: /Stopped: Docs sweep/ })).toBeInTheDocument();
    expect(container.querySelector('.lucide-circle-check')).toBeNull();
    renderWithIdx(<NoticeRow id="s2" part={{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: 'Background command "Build the app" completed (exit code 0)' }} />);
    expect(screen.getByRole('button', { name: /Finished: Build the app/ })).toBeInTheDocument();
    // A notice the host already titled keeps its own words (live:bgjobs D: "Background job ended: …", its exit code unknown).
    renderWithIdx(<NoticeRow id="s3" part={{ type: 'notice', kind: 'task_done', taskId: 'd1', title: 'Background job ended: Start the upload', detail: 'Its exit code is not known.' }} />);
    expect(screen.getByRole('button', { name: /Background job ended: Start the upload/ })).toBeInTheDocument();
  });
});
