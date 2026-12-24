import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { FilesResult } from './ResultBlock';
import { buildTimeline } from './timeline';
import { WorkRow } from './WorkRow';

describe('ticket 505: the Worked row and the changed-files card count the same files', () => {
  const messages = [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('edit both')], ts: 1 }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/proj/a.txt' } }, textPart('done')], ts: 2 }),
    makeMessage({ id: 'r1', sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id: 't1', output: 'ok', isError: false }], ts: 3 }),
    makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', ts: 4, parts: [{ type: 'worked', durationMs: 5000, toolCount: 2 }, { type: 'files_changed', files: [{ path: '/proj/a.txt', add: 1, del: 0 }, { path: '/elsewhere/b.txt', add: 2, del: 0 }] }] }),
  ];
  it('the row says 2 files when the card lists 2 (one edit call was seen, the CLI reported two)', () => {
    const items = buildTimeline(messages, false);
    const work = items.find((i) => i.kind === 'work');
    expect(work && work.kind === 'work' ? work.fileCount : undefined).toBe(2);
    renderWithIdx(<WorkRow item={work as Extract<typeof items[number], { kind: 'work' }>} now={0} />);
    expect(screen.getByRole('button', { name: /2 files/ })).toBeInTheDocument();
  });
  it('ticket 632: a file outside the project sits under one "Outside the project" sub-header; one inside does not', () => {
    renderWithIdx(<FilesResult sessionId="s1" messageId="turn:1" diffAvailable={false} files={[{ path: '/proj/a.txt', add: 1, del: 0 }, { path: '/elsewhere/b.txt', add: 2, del: 0 }]} />, {
      state: { projects: { p1: makeProject({ id: 'p1', path: '/proj' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, activeProjectId: 'p1' },
    });
    fireEvent.click(screen.getByTestId('turn-end-head'));
    const tags = document.querySelectorAll('[data-outside]');
    expect(tags).toHaveLength(1);
    expect(tags[0]).toHaveTextContent('Outside the project');
    expect(document.querySelector('[data-changed-file="/elsewhere/b.txt"]')?.querySelector('[data-outside]')).toBeNull();
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('2 files changed');
  });
});
