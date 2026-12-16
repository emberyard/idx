import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AnswerActions } from './AnswerActions';
import { ChangedChip } from './ChangedChip';
import { TurnEndCard } from './TurnEndCard';
import { buildTimeline } from './timeline';

const project = makeProject({ id: 'p1', path: '/proj' });
const state = { activeProjectId: 'p1', projects: { p1: project } };
const changed = { messageId: 'm1', diff: true, files: [{ path: '/proj/a.txt', add: 50, del: 3 }, { path: '/elsewhere/index.html', add: 0, del: 0 }] };

describe('ticket 1798: changed-files chip', () => {
  it('shows the count and +/-, and a click opens Changes', async () => {
    const { user, store } = renderWithIdx(<ChangedChip sessionId="s1" changed={changed} />, { state });
    const chip = screen.getByTestId('changed-chip-open');
    expect(chip).toHaveTextContent('2 files');
    expect(chip).toHaveTextContent('+50');
    expect(chip).toHaveTextContent('−3');
    await user.click(chip);
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'm1' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('the list names files, puts outside-the-project ones under their label, and keeps the file menu', async () => {
    const { user } = renderWithIdx(<ChangedChip sessionId="s1" changed={changed} />, { state });
    expect(screen.queryByTestId('changed-chip-list')).toBeNull();
    await user.click(screen.getByTestId('changed-chip-toggle'));
    expect(screen.getByTestId('changed-chip-list')).toBeInTheDocument();
    expect(screen.getByTestId('changed-chip-outside')).toBeInTheDocument();
    expect(document.querySelector('[data-changed-file="a.txt"]')).not.toBeNull();
    fireEvent.contextMenu(document.querySelector('[data-changed-file="a.txt"]')!);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
  });
  it('rides on the answer row, and the files row draws no card when only the chip applies', () => {
    renderWithIdx(<AnswerActions sessionId="s1" latest answer={{ markdown: 'x', promptId: null, changed }} />, { state });
    expect(screen.getByTestId('changed-chip')).toBeInTheDocument();
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="m1" files={changed.files} diffAvailable latest={false} lean />, { state });
    expect(screen.queryByTestId('turn-end-card')).toBeNull();
  });
  it('the timeline hands the turn files to the answer and marks the files row as chipped', () => {
    const items = buildTimeline([
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('Done.'), { type: 'worked', durationMs: 5000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'a.txt', add: 4, del: 1 }], diff: true }], ts: 2 }),
    ], false);
    const text = items.find((i) => i.kind === 'text');
    const files = items.find((i) => i.kind === 'files');
    expect(text?.kind === 'text' && text.answer?.changed?.files).toHaveLength(1);
    expect(files?.kind === 'files' && files.chipped).toBe(true);
  });
});
