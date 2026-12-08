import { NEXT_STEPS, RENDERER } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { setSimplerForTest, useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

// IDX-1655 (audit 9): in a short window the job line and Next step share ONE strip above the box.
const setHeight = (h: number): void => { Object.defineProperty(window, 'innerHeight', { configurable: true, value: h }); };
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const row = (n: number): OrchRow => ({ childId: U(n), mainId: 's1', task: `Task ${n}`, cli: 'claude', profileId: 'personal', model: null, state: 'working', createdAt: Date.now() - n * 1000, startedAt: Date.now(), finishedAt: null, lastLine: '' });
const board = (rows: OrchRow[]): OrchBoard => ({ mainId: 's1', perMain: 4, rows, tokens: null, leadOn: true, via: 'tools', cannot: null, child: false });
const setLab = (): void => {
  const lab = { id: NEXT_STEPS.labId, name: 'Next-step chips', what: 'w', writes: 'w', since: '0.1.60', ships: 'on' as const, limited: { kind: 'projects' as const }, state: 'on', projects: [], cap: null } as LabRow;
  useLabsStore.setState({ snapshot: { features: [lab] } as unknown as LabsSnapshot, load: 'ready' });
};
const state = () => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo', path: '/work/x' }) }, windowProjectIds: ['p1'], profiles: [makeProfile({ id: 'personal' })],
  activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier')] })] },
  nextSteps: { s1: ['run the tests'] },
}) as never;

beforeEach(() => { setSimplerForTest(false); setLab(); });
afterEach(() => { setSimplerForTest(null); useLabsStore.setState({ snapshot: null, load: 'loading' }); setHeight(768); });

describe('IDX-1655 short window: one compact strip', () => {
  it('at 480 px high the job line and Next step sit in one strip', async () => {
    setHeight(RENDERER.shortWindowPx - 120);
    renderWithIdx(<Composer />, { client: createFakeHost({ 'orchestration.board': () => board([row(1)]) }), state: state() });
    const line = await screen.findByTestId('status-line');
    const strip = screen.getByTestId('compact-strip');
    expect(strip.contains(line)).toBe(true);
    expect(strip.contains(screen.getByTestId('next-steps'))).toBe(true);
  });
  it('in a tall window they stay two rows', async () => {
    setHeight(RENDERER.shortWindowPx + 200);
    renderWithIdx(<Composer />, { client: createFakeHost({ 'orchestration.board': () => board([row(1)]) }), state: state() });
    await screen.findByTestId('status-line');
    expect(screen.queryByTestId('compact-strip')).toBeNull();
    expect(screen.getByTestId('next-steps')).toBeInTheDocument();
  });
});
