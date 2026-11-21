import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareLane, CompareRun } from '../host/rpc';
import type { IdxState } from '../store/store';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { projectChats } from '../store/selectors';
import { TryPage } from './TryPage';
import { TryRows } from './TryRows';
import { resetTryHide, setTryRuns, triesFor } from './tryHide';

const C = TRY_N_WAYS.copy;
const BANNED = /Try N ways|Not reported|Where they agree|Where they differ|Steer|Refresh|Try 1\/3/;
const ready = { status: 'ready' as const, error: null };

afterEach(() => { resetTryHide(); });

function lane(over: Partial<CompareLane> = {}): CompareLane {
  return {
    n: 1, sessionId: 's1', title: 'Explain the flag', label: 'Claude Sonnet', kind: 'claude', model: null,
    worktree: null, branch: null, port: null, state: 'active', status: 'working', answer: null,
    diff: null, tests: { state: 'none', exitCode: null, tail: '', ms: null }, installError: null,
    ms: null, costUsd: null, outTokens: null, risks: [], ...over,
  };
}

function runOf(lanes: CompareLane[], over: Partial<CompareRun> = {}): CompareRun {
  return {
    id: 'r1', projectId: 'p1', mode: 'research', task: 'Explain the flag', sourceSessionId: null,
    baseSha: null, createdAt: 1, testCommand: null, keptLane: null, lanes,
    agree: ['They share this sentence.'], differ: [{ n: 1, text: 'Only one says this.' }], ...over,
  };
}

function mount(run: CompareRun, state: Partial<IdxState> = {}) {
  const client = createFakeHost({ 'compare.get': async () => run });
  setTryRuns([{
    id: run.id, projectId: run.projectId, task: run.task, lanes: run.lanes.length,
    laneSessionIds: run.lanes.map((item) => item.sessionId), archived: false, keptLane: run.keptLane, needsYou: false,
  }]);
  const messagesLoad = Object.fromEntries(run.lanes.map((item) => [item.sessionId, ready]));
  return renderWithIdx(<TryPage runId={run.id} />, { client, state: { messagesLoad, activeProjectId: run.projectId, view: 'chat', ...state } });
}

async function shown(run: CompareRun, state?: Partial<IdxState>) {
  const view = mount(run, state);
  await waitFor(() => expect(document.querySelector('[data-try-lane]')).not.toBeNull());
  return view;
}

describe('try page', () => {
  it('shows a known time and cost, and nothing when neither is known', async () => {
    const both = lane({ n: 1, sessionId: 's1', label: 'Claude Sonnet', status: 'done', ms: 12_000, costUsd: 0.29 });
    const timeOnly = lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'done', ms: 12_000, costUsd: null });
    const none = lane({ n: 3, sessionId: 's3', label: 'Cursor', status: 'done', ms: null, costUsd: null });
    const zero = lane({ n: 4, sessionId: 's4', label: 'Grok', status: 'done', ms: 0, costUsd: 0 });
    await shown(runOf([both, timeOnly, none, zero]));
    const meta = [...document.querySelectorAll('[data-lane-meta]')].map((el) => el.textContent);
    expect(meta).toEqual(['12s · $0.29', '12s']);
    expect(document.body.textContent ?? '').not.toMatch(BANNED);
    expect(document.body.textContent ?? '').not.toContain('Plan only');
    expect(screen.queryByText('No answer yet.')).toBeNull();
  });

  it('a working run shows the working mark and its answer as it arrives', async () => {
    const working = lane({ n: 1, sessionId: 's1', status: 'working' });
    const answering = lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'working' });
    const quiet = lane({ n: 3, sessionId: 's3', label: 'Cursor', status: 'working' });
    await shown(runOf([working, answering, quiet]), {
      messages: {
        s2: [
          makeMessage({ id: 'u1', sessionId: 's2', role: 'user', parts: [textPart('Explain the flag')] }),
          makeMessage({ id: 'a1', sessionId: 's2', role: 'assistant', parts: [textPart('The flag stays on.')] }),
        ],
      },
    });
    expect(document.querySelectorAll('[data-glyph="working"]')).toHaveLength(2);
    expect(screen.getByText('The flag stays on.')).toBeInTheDocument();
    expect(screen.queryByText('Explain the flag', { selector: '[data-try-lane] *' })).toBeNull();
    const asking = document.querySelector('[data-try-lane="2"]');
    expect(asking?.textContent).toContain('The flag stays on.');
    expect(asking?.textContent).not.toContain('Explain the flag');
    expect(screen.getAllByRole('button', { name: C.stopLane })).toHaveLength(3);
    expect(screen.queryByText('No answer yet.')).toBeNull();
  });

  it('a run that needs the person shows the request in the column', async () => {
    const asking = lane({ n: 1, sessionId: 's1', status: 'needs_you' });
    await shown(runOf([asking, lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'done' })]), {
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) },
      permissions: { s1: [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'ls -la' } })] },
    });
    expect(document.querySelector('[data-permission-card="s1"]')).not.toBeNull();
    expect(document.querySelector('[data-try-lane="1"] [data-lane-status]')?.textContent).toBe('Needs you');
    expect(document.querySelector('[data-try-lane="1"]')?.querySelector('[data-glyph="working"]')).toBeNull();
    expect(document.querySelector('[data-try-lane="1"]')?.textContent).not.toContain(C.stopLane);
  });

  it('Keep this one is quiet until that run is Done', async () => {
    const done = lane({ n: 1, sessionId: 's1', label: 'Claude', status: 'done', answer: 'Use the flag.' });
    const working = lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'working' });
    const asking = lane({ n: 3, sessionId: 's3', label: 'Cursor', status: 'needs_you' });
    await shown(runOf([done, working, asking]), {
      sessions: {
        s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }),
        s2: makeSession({ id: 's2', projectId: 'p1', status: 'working' }),
        s3: makeSession({ id: 's3', projectId: 'p1', status: 'needs_you' }),
      },
    });
    const keeps = screen.getAllByRole('button', { name: C.keep });
    expect(keeps).toHaveLength(3);
    expect(keeps.map((button) => button.getAttribute('data-variant'))).toEqual(['primary', 'quiet', 'quiet']);
    const primary = [...document.querySelectorAll('[data-try-page] [data-variant="primary"]')].map((el) => el.textContent);
    expect(primary).toEqual([C.keep]);
  });

  it('Keep this one leaves that column, marked Kept', async () => {
    const lanes = [
      lane({ n: 1, sessionId: 's1', label: 'Claude Sonnet', status: 'done', answer: 'Use the flag.' }),
      lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'done', answer: 'Skip the flag.' }),
      lane({ n: 3, sessionId: 's3', label: 'Cursor', status: 'working' }),
    ];
    const { user, client } = await shown(runOf(lanes));
    client.handlers['compare.keep'] = async () => runOf(
      lanes.map((item) => item.n === 1 ? { ...item, state: 'kept', status: 'done' } : { ...item, state: 'discarded' }),
      { keptLane: 1 },
    );
    await user.click(screen.getAllByRole('button', { name: C.keep })[0]!);
    await waitFor(() => expect(document.querySelectorAll('[data-try-lane]')).toHaveLength(1));
    expect(document.querySelector('[data-lane-status]')?.textContent).toBe(C.kept);
    expect(document.querySelector('[data-lane-name]')?.textContent).toBe('Claude Sonnet');
    expect(screen.queryByRole('button', { name: C.keep })).toBeNull();
    expect(screen.getByText('Use the flag.')).toBeInTheDocument();
    expect(screen.queryByText('Skip the flag.')).toBeNull();
  });

  it('under 900px the columns become tabs', async () => {
    const previous = globalThis.ResizeObserver;
    class Narrow {
      constructor(private cb: ResizeObserverCallback) {}
      observe(): void {
        const rect = { width: 800, height: 600, x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800, toJSON: () => ({}) };
        this.cb([{ contentRect: rect }] as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = Narrow as unknown as typeof ResizeObserver;
    try {
      await shown(runOf([
        lane({ n: 1, sessionId: 's1', label: 'Claude Sonnet', status: 'needs_you' }),
        lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'working' }),
      ]));
      expect(document.querySelector('[data-try-tabs]')).not.toBeNull();
      expect(document.querySelector('[data-try-columns]')).toBeNull();
      expect(document.querySelectorAll('[data-try-lane]')).toHaveLength(1);
      expect(screen.getByRole('tab', { name: 'Claude Sonnet' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      globalThis.ResizeObserver = previous;
    }
  });

  it('one note goes to every run, and Remove this try archives it', async () => {
    const run = runOf([lane({ status: 'done', answer: 'Use the flag.' })]);
    const { user, client } = await shown(run);
    client.handlers['compare.note'] = async () => run;
    client.handlers['compare.archive'] = async () => ({ ...run, archived: true });
    const box = screen.getByRole('textbox', { name: C.notePlaceholder });
    expect(box).toHaveAttribute('placeholder', C.notePlaceholder);
    await user.type(box, 'Look again');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'compare.note' && (c.params as { text?: string }).text === 'Look again')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: C.removeTry }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'compare.archive')).toBe(true));
    expect(triesFor('p1')).toEqual([]);
  });

  it('the feature source does not carry the rejected words', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const file of ['TryPage.tsx', 'CompareDialog.tsx', 'TryRows.tsx']) {
      expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(BANNED);
    }
  });
});

describe('try row', () => {
  it('lists the try once, with the count, and hides the lane chats', () => {
    const sessions = {
      l1: makeSession({ id: 'l1', projectId: 'p1', title: 'Try 1/3: explain', status: 'needs_you' }),
      l2: makeSession({ id: 'l2', projectId: 'p1', title: 'Try 2/3: explain' }),
      l3: makeSession({ id: 'l3', projectId: 'p1', title: 'Renamed by the agent' }),
      real: makeSession({ id: 'real', projectId: 'p1', title: 'Real chat' }),
    };
    setTryRuns([{
      id: 'r1', projectId: 'p1', task: 'Explain the flag', lanes: 3,
      laneSessionIds: ['l1', 'l2', 'l3'], archived: false, keptLane: null, needsYou: false,
    }]);
    expect(projectChats({ sessions, pendingArchive: {} }, 'p1').map((s) => s.id)).toEqual(['real']);
    renderWithIdx(<TryRows projectId="p1" />, {
      state: { sessions, projects: { p1: makeProject({ id: 'p1', name: 'Site' }) }, activeProjectId: 'p1', view: 'chat' },
    });
    expect(document.querySelectorAll('[data-try-row]')).toHaveLength(1);
    expect(document.querySelector('[data-try-ways]')?.textContent).toBe('3 ways');
    expect(document.querySelector('[data-row-mark-kind="needs"]')).not.toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(/Try \d\/\d/);
    expect(screen.getByText('Explain the flag')).toBeInTheDocument();
  });
});
