import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LABS, LESSONS } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import type { Lesson } from '../host/rpc';
import { AnswerActions } from '../chat/AnswerActions';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Lessons } from './Lessons';
import { openLessons, useLessonsUi } from './lessonsUi';

/** IDX-522: Save as lesson under an answer and the Lessons list, behind Labs ▸ Lessons. */
const C = LESSONS.copy;
const setLab = (st: 'on' | 'off'): void => {
  const f = LABS.features.find((x) => x.id === LESSONS.labId)!;
  const row = { id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships, limited: f.limited, state: st, projects: [], cap: null } as LabRow;
  act(() => useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' }));
};
const state = () => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude' }) },
});
const lesson = (over: Partial<Lesson> = {}): Lesson => ({ id: 'l1', title: 'Port in use', symptom: 'EADDRINUSE', fix: 'Kill it', projectId: null, cli: 'claude', status: 'active', evidence: [], sessionId: null, byId: null, createdAt: Date.now() - 1000, updatedAt: Date.now(), ...over });
const answer = { markdown: 'Run lsof', promptId: 'm1' };
beforeEach(() => { act(() => useLessonsUi.setState({ list: false, save: null })); });
afterEach(() => act(() => useLabsStore.setState({ snapshot: null, load: 'loading' })));

describe('Lessons (IDX-522)', () => {
  it('Off: no Save as lesson button and no dialogs', () => {
    setLab('off');
    renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { state: state() });
    expect(screen.queryByRole('button', { name: C.saveAs })).toBeNull();
    act(() => openLessons());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('On: Save as lesson opens the form prefilled with the answer, and saving sends one lesson.add with project, CLI and evidence', async () => {
    setLab('on');
    const client = createFakeHost({ 'lesson.add': (p) => lesson({ ...p, evidence: p.evidence ?? [] } as Partial<Lesson>) });
    const { user } = renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { client, state: state() });
    await user.click(screen.getByRole('button', { name: C.saveAs }));
    expect(screen.getByLabelText(C.fields.fix)).toHaveValue('Run lsof');
    const save = screen.getByRole('button', { name: C.save });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(C.fields.title), 'Port in use');
    await user.type(screen.getByLabelText(C.fields.symptom), 'EADDRINUSE on 3000');
    await user.click(save);
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'lesson.add')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'lesson.add')!.params).toMatchObject({
      title: 'Port in use', symptom: 'EADDRINUSE on 3000', fix: 'Run lsof', sessionId: 's1', projectId: 'p1', cli: 'claude', evidence: [{ kind: 'message', ref: 'm1' }],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the list searches on demand, shows disputed lessons with what disputes them, and marking never deletes', async () => {
    setLab('on');
    const rows = [lesson(), lesson({ id: 'l2', title: 'Old idea', status: 'disputed', byId: 'l1' })];
    const client = createFakeHost({ 'lesson.search': () => rows, 'lesson.setStatus': (p) => lesson({ id: p.id, status: p.status }) });
    const { user } = renderWithIdx(<Lessons />, { client, state: state() });
    expect(client.calls.some((c) => c.method === 'lesson.search')).toBe(false); // nothing is looked up until the person opens it
    act(() => openLessons());
    await screen.findByText('Old idea');
    expect(screen.getByText(new RegExp(C.disputedBy('Port in use')))).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(C.searchPlaceholder), 'port');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'lesson.search' && (c.params as { query?: string }).query === 'port')).toBe(true));
    await user.click(screen.getAllByRole('button', { name: C.markFalse })[0]!);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'lesson.setStatus')?.params).toEqual({ id: 'l1', status: 'false' }));
    expect(client.calls.map((c) => c.method).filter((m) => /delete|remove/.test(m))).toEqual([]);
  });
});
