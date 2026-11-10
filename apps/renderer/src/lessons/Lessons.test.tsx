import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LESSONS } from '#config';
import type { Lesson, LessonConflict } from '../host/rpc';
import { AnswerActions } from '../chat/AnswerActions';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Lessons } from './Lessons';
import { openLessons, useLessonsUi } from './lessonsUi';

/** IDX-522: Save as lesson under an answer and the Lessons list, behind Labs ▸ Lessons. */
const C = LESSONS.copy;
const state = () => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude' }) },
});
const lesson = (over: Partial<Lesson> = {}): Lesson => ({ id: 'l1', title: 'Port in use', symptom: 'EADDRINUSE', fix: 'Kill it', projectId: null, cli: 'claude', status: 'active', evidence: [], tags: [], sessionId: null, byId: null, createdAt: Date.now() - 1000, updatedAt: Date.now(), ...over });
const answer = { markdown: 'Run lsof', promptId: 'm1' };
beforeEach(() => { act(() => useLessonsUi.setState({ list: false, save: null })); });

describe('Lessons (IDX-522)', () => {
  it('Save as lesson opens the form prefilled with the answer, and saving sends one lesson.add with project, CLI and evidence', async () => {
    const client = createFakeHost({ 'lesson.check': () => [], 'lesson.add': (p) => lesson({ ...p, evidence: p.evidence ?? [] } as Partial<Lesson>) });
    const { user } = renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { client, state: state() });
    await user.click(screen.getByRole('button', { name: 'More answer actions' }));
    await user.click(screen.getByRole('menuitem', { name: new RegExp(C.saveAs) }));
    expect(screen.getByLabelText(C.fields.fix)).toHaveValue('Run lsof');
    const save = screen.getByRole('button', { name: C.save });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(C.fields.title), 'Port in use');
    await user.type(screen.getByLabelText(C.fields.symptom), 'EADDRINUSE on 3000');
    await user.click(save);
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'lesson.add')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'lesson.add')!.params).toMatchObject({
      title: 'Port in use', symptom: 'EADDRINUSE on 3000', fix: 'Run lsof', sessionId: 's1', projectId: 'p1', cli: 'claude', evidence: [{ kind: 'message', ref: 'm1', sessionId: 's1', messageId: 'm1' }],
    });
    expect(client.calls.find((c) => c.method === 'lesson.check')!.params).toMatchObject({ title: 'Port in use', fix: 'Run lsof', projectId: 'p1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the list searches on demand, shows disputed lessons with what disputes them, and marking never deletes', async () => {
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

  const fillForm = async (user: ReturnType<typeof renderWithIdx>['user']) => {
    await user.click(screen.getByRole('button', { name: 'More answer actions' }));
    await user.click(screen.getByRole('menuitem', { name: new RegExp(C.saveAs) }));
    await user.type(screen.getByLabelText(C.fields.title), 'Cache for the build');
    await user.type(screen.getByLabelText(C.fields.symptom), 'build is slow without a cache');
  };
  const conflict = (): LessonConflict => ({ lesson: lesson({ id: 'old1', title: 'Cache for the build', symptom: 'slow', fix: 'Enable the cache' }), score: 1, kind: 'words', words: ['disabl', 'enabl'] });

  it('a saved lesson that says the opposite is shown beside the new one before anything is saved; the default keeps both', async () => {
    const client = createFakeHost({ 'lesson.check': () => [conflict()], 'lesson.add': (p) => lesson({ ...p, evidence: [] } as Partial<Lesson>) });
    const { user } = renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { client, state: state() });
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: C.save }));
    await screen.findByText(C.contradiction.heading);
    expect(client.calls.some((c) => c.method === 'lesson.add')).toBe(false);
    expect(screen.getByText(C.contradiction.yours)).toBeInTheDocument();
    expect(screen.getByText(C.contradiction.earlier)).toBeInTheDocument();
    expect(screen.getByText(C.contradiction.why(C.contradiction.reasonWords('disabl', 'enabl')))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: C.contradiction.keepBoth })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('button', { name: C.save }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'lesson.add')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'lesson.add')!.params).not.toHaveProperty('supersedes');
  });

  it('choosing Replace sends supersedes for that lesson only; Back returns to the form', async () => {
    const client = createFakeHost({ 'lesson.check': () => [conflict()], 'lesson.add': (p) => lesson({ ...p, evidence: [] } as Partial<Lesson>) });
    const { user } = renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { client, state: state() });
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: C.save }));
    await screen.findByText(C.contradiction.heading);
    await user.click(screen.getByRole('button', { name: C.back }));
    expect(screen.getByLabelText(C.fields.title)).toHaveValue('Cache for the build');
    await user.click(screen.getByRole('button', { name: C.save }));
    await screen.findByText(C.contradiction.heading);
    await user.click(screen.getByRole('radio', { name: C.contradiction.supersede }));
    await user.click(screen.getByRole('button', { name: C.save }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'lesson.add')?.params).toMatchObject({ supersedes: ['old1'] }));
  });

  it('a lesson is still saved when the check cannot run', async () => {
    const client = createFakeHost({ 'lesson.check': () => { throw new Error('no'); }, 'lesson.add': (p) => lesson({ ...p, evidence: [] } as Partial<Lesson>) });
    const { user } = renderWithIdx(<><AnswerActions sessionId="s1" answer={answer} latest /><Lessons /></>, { client, state: state() });
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: C.save }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'lesson.add')).toHaveLength(1));
  });

  it('the evidence picker lists the chat\'s messages, files and commands, and attaching one keeps a link back (chat, step, time)', async () => {
    const messages = [
      makeMessage({ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'why does the build fail?' }], ts: 100 }),
      makeMessage({ id: 'a1', role: 'assistant', ts: 200, parts: [
        { type: 'text', text: 'Fixing the config' },
        { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/Users/r/finance/src/build.ts' } },
        { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'pnpm build' } },
        { type: 'tool_result', id: 't2', output: 'error TS2304', isError: true },
      ] }),
    ];
    const client = createFakeHost({ 'lesson.search': () => [lesson()], 'lesson.update': (p) => lesson({ evidence: p.evidence ?? [] }) });
    const { user } = renderWithIdx(<Lessons />, { client, state: { ...state(), messages: { s1: messages } } });
    act(() => openLessons());
    await screen.findByText('Port in use');
    await user.click(screen.getByRole('button', { name: C.evidence.add }));
    const picker = await screen.findByLabelText(C.evidence.pickerSearch);
    expect(picker).toBeInTheDocument();
    expect(screen.getByText('build.ts')).toBeInTheDocument();
    expect(screen.getByText('pnpm build')).toBeInTheDocument();
    expect(screen.getByText(/why does the build fail/)).toBeInTheDocument();
    await user.type(picker, 'pnpm');
    expect(screen.queryByText('build.ts')).toBeNull();
    await user.click(screen.getByRole('button', { name: C.evidence.attach }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'lesson.update')?.params).toMatchObject({
      id: 'l1', evidence: [{ kind: 'command', label: 'Failed: pnpm build', ref: 'pnpm build', sessionId: 's1', messageId: 'a1', at: 200 }],
    }));
  });

  it('Copy as context puts the best lessons in the message box and sends nothing', async () => {
    const client = createFakeHost({ 'lesson.search': () => [lesson()], 'lesson.context': () => ({ text: 'LESSONS TEXT', ids: ['l1'] }) });
    const { user, store } = renderWithIdx(<Lessons />, { client, state: { ...state(), messages: { s1: [makeMessage({ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'port 3000 is busy' }] })] } } });
    act(() => openLessons());
    await screen.findByText('Port in use');
    await user.click(screen.getByRole('button', { name: C.copyContext }));
    await waitFor(() => expect(store.getState().composerInsert?.text).toBe('LESSONS TEXT'));
    expect(client.calls.find((c) => c.method === 'lesson.context')?.params).toEqual({ query: 'port 3000 is busy', projectId: 'p1' });
    expect(client.calls.map((c) => c.method).filter((m) => /send|create/.test(m))).toEqual([]);
    await waitFor(() => expect(useLessonsUi.getState().list).toBe(false));
  });

  it('Copy as context uses the typed words first, and says so when nothing matches (the box stays as it was)', async () => {
    const client = createFakeHost({ 'lesson.search': () => [lesson()], 'lesson.context': () => ({ text: '', ids: [] }) });
    const { user, store } = renderWithIdx(<Lessons />, { client, state: state() });
    act(() => openLessons());
    await screen.findByText('Port in use');
    await user.type(screen.getByPlaceholderText(C.searchPlaceholder), 'docker');
    await user.click(screen.getByRole('button', { name: C.copyContext }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'lesson.context')?.params).toEqual({ query: 'docker', projectId: 'p1' }));
    expect(store.getState().composerInsert).toBeNull();
    expect(useLessonsUi.getState().list).toBe(true);
  });
});
