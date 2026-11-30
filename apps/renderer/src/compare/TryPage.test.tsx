import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareLane, CompareRun } from '../host/rpc';
import type { IdxState } from '../store/store';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { projectChats } from '../store/selectors';
import { shownAsk } from './laneAsk';
import { TryPage } from './TryPage';
import { TryRows } from './TryRows';
import { Sidebar } from '../sidebar/Sidebar';
import { DEFAULT_NAV } from '../store/nav';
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
    const asking = document.querySelector('[data-try-lane="2"]');
    expect(asking?.textContent).toContain('The flag stays on.');
    expect(screen.getAllByRole('button', { name: C.stopLane })).toHaveLength(3);
    expect(screen.queryByText('No answer yet.')).toBeNull();
  });

  it('each lane reads like a chat: the task as the person\'s bubble, then the answer', async () => {
    const loaded = lane({ n: 1, sessionId: 's1', status: 'done' });
    const notLoaded = lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'working' });
    await shown(runOf([loaded, notLoaded]), {
      messages: {
        s1: [
          makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Explain the flag')] }),
          makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('The flag stays on.')] }),
        ],
      },
    });
    for (const n of ['1', '2']) {
      const bubbles = [...document.querySelectorAll(`[data-try-lane="${n}"] [data-user-row] [data-bubble]`)].map((el) => el.textContent);
      expect(bubbles).toEqual(['Explain the flag']);
    }
    const first = document.querySelector('[data-try-lane="1"] [data-lane-scroll]')!;
    const bubble = first.querySelector('[data-user-row]')!;
    const answer = first.querySelector('[data-lane-answer]')!;
    expect(bubble.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bubble.className).toContain('justify-end');
  });

  it('a follow-up said to all of them shows in every lane, in order, before that lane\'s reply', async () => {
    const ask = (sessionId: string) => [
      makeMessage({ id: `${sessionId}-u1`, sessionId, role: 'user', parts: [textPart('Explain the flag')] }),
      makeMessage({ id: `${sessionId}-a1`, sessionId, role: 'assistant', parts: [textPart('First answer.')] }),
      makeMessage({ id: `${sessionId}-u2`, sessionId, role: 'user', parts: [textPart('Keep it short.')] }),
    ];
    await shown(runOf([lane({ n: 1, sessionId: 's1', status: 'done' }), lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'working' })]), {
      messages: {
        s1: [...ask('s1'), makeMessage({ id: 's1-a2', sessionId: 's1', role: 'assistant', parts: [textPart('Short answer.')] })],
        s2: [...ask('s2').slice(0, 2), makeMessage({ id: 's2-u2', sessionId: 's2', role: 'user', queued: true, parts: [textPart('Keep it short.')] })],
      },
    });
    const order = (n: string) => [...document.querySelectorAll(`[data-try-lane="${n}"] [data-user-row] [data-bubble], [data-try-lane="${n}"] [data-lane-answer]`)].map((el) => el.textContent);
    expect(order('1')).toEqual(['Explain the flag', 'First answer.', 'Keep it short.', 'Short answer.']);
    expect(order('2')).toEqual(['Explain the flag', 'First answer.', 'Keep it short.']);
  });

  it('lines the app adds for the agent never show', async () => {
    const code = lane({ n: 1, sessionId: 's1', status: 'done', port: 4100 });
    const research = lane({ n: 2, sessionId: 's2', label: 'Gemini', status: 'done' });
    await shown(runOf([code, research]), {
      messages: {
        s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart(`Explain the flag\n\n${C.portAsk(4100)}\n\nKeep it short.`)] })],
        s2: [makeMessage({ id: 'u2', sessionId: 's2', role: 'user', parts: [textPart(`${C.answersOnly}\n\nExplain the flag`)] })],
      },
    });
    const text = document.querySelector('[data-try-page]')?.textContent ?? '';
    expect(text).not.toContain('dev server');
    expect(text).not.toContain(C.answersOnly);
    expect(shownAsk(`Explain the flag\n\n${C.portAsk(4100)}\n\nKeep it short.`)).toBe('Explain the flag\n\nKeep it short.');
    expect(shownAsk(`${C.answersOnly}\n\nExplain the flag`)).toBe('Explain the flag');
    expect(shownAsk('Use port 4100 if you like.')).toBe('Use port 4100 if you like.');
  });

  it('an added line never reaches the person\'s bubble or a title, even when the task itself carries one', async () => {
    const dirty = `${C.answersOnly}\n\nExplain the flag\n\n${C.portAsk(4100)}`;
    await shown(runOf([lane({ n: 1, sessionId: 's1', status: 'working', port: 4100 }), lane({ n: 2, sessionId: 's2', status: 'done', port: 4101 })], { task: dirty }), {
      messages: { s2: [makeMessage({ id: 'u2', sessionId: 's2', role: 'user', parts: [textPart(`Explain the flag\n\n${C.portAsk(4101)}`)] })] },
    });
    const bubbles = [...document.querySelectorAll('[data-try-lane] [data-user-row] [data-bubble]')].map((el) => el.textContent);
    expect(bubbles).toEqual(['Explain the flag', 'Explain the flag']);
    const titles = [document.querySelector('[data-try-page] > header')?.textContent ?? '', ...[...document.querySelectorAll('[data-lane-header]')].map((el) => el.textContent ?? '')];
    for (const title of titles) {
      expect(title).not.toContain('dev server');
      expect(title).not.toContain(C.answersOnly);
    }
    expect(titles[0]).toContain('Explain the flag');
  });

  it('lanes on the same agent are numbered; different agents keep the plain name', async () => {
    await shown(runOf([
      lane({ n: 1, sessionId: 's1', label: 'Claude' }), lane({ n: 2, sessionId: 's2', label: 'Gemini' }), lane({ n: 3, sessionId: 's3', label: 'Claude' }),
    ]));
    expect([...document.querySelectorAll('[data-lane-name]')].map((el) => el.textContent)).toEqual(['Claude · 1', 'Gemini', 'Claude · 2']);
    expect(document.querySelector('[data-lane-number]')?.className).toContain('text-muted-foreground');
  });

  it('a lane opens at its newest line and follows new output, until the person scrolls up in it', async () => {
    const first = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Explain the flag')] }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('First answer.')] }),
    ];
    const proto = HTMLElement.prototype;
    const tops = new WeakMap<Element, number>();
    let height = 2000;
    const lane1 = (el: Element): boolean => el.hasAttribute('data-lane-scroll');
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get(this: Element) { return lane1(this) ? height : 0; } });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get(this: Element) { return lane1(this) ? 400 : 0; } });
    Object.defineProperty(proto, 'scrollTop', {
      configurable: true,
      get(this: Element) { return tops.get(this) ?? 0; },
      set(this: Element, value: number) { if ((tops.get(this) ?? 0) === value) return; tops.set(this, value); this.dispatchEvent(new Event('scroll')); },
    });
    try {
      const { store } = await shown(runOf([lane({ n: 1, sessionId: 's1', status: 'done' })]), { messages: { s1: first } });
      const el = document.querySelector<HTMLElement>('[data-try-lane="1"] [data-lane-scroll]')!;
      expect(el.scrollTop).toBe(2000);
      height = 2600;
      act(() => { store.setState({ messages: { s1: [...first, makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('More.')] })] } }); });
      expect(el.scrollTop).toBe(2600);
      act(() => { el.scrollTop = 900; });
      height = 3200;
      act(() => { store.setState({ messages: { s1: [...first, makeMessage({ id: 'a3', sessionId: 's1', role: 'assistant', parts: [textPart('Even more.')] })] } }); });
      expect(el.scrollTop).toBe(900);
    } finally {
      for (const key of ['scrollTop', 'scrollHeight', 'clientHeight']) delete (proto as unknown as Record<string, unknown>)[key];
    }
  });

  it('Keep this one and Open chat sit in the lane header', async () => {
    await shown(runOf([lane({ n: 1, sessionId: 's1', status: 'done', answer: 'Use the flag.' })]), {
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }) },
    });
    const header = document.querySelector('[data-try-lane="1"] [data-lane-header]')!;
    const names = [...header.querySelectorAll('button')].map((button) => button.textContent);
    expect(names).toEqual([C.open_chat, C.keep]);
    expect(document.querySelector('[data-try-lane="1"] footer')).toBeNull();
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
  it('a project whose only items are tries does not say it has no chats', () => {
    const projects = { p1: makeProject({ id: 'p1', name: 'Site', kind: 'repo', path: '/code/site', lastOpenedAt: 30 }), p2: makeProject({ id: 'p2', name: 'Docs', kind: 'repo', path: '/code/docs', lastOpenedAt: 20 }) };
    const lanes = { l1: makeSession({ id: 'l1', projectId: 'p1', title: 'Try 1/2' }), l2: makeSession({ id: 'l2', projectId: 'p1', title: 'Try 2/2' }) };
    setTryRuns([{ id: 'r1', projectId: 'p1', task: 'Explain the flag', lanes: 2, laneSessionIds: ['l1', 'l2'], archived: false, keptLane: null, needsYou: false }]);
    renderWithIdx(<Sidebar />, { state: { recentLoad: ready, projects, sessions: lanes, activeProjectId: 'p2', windowProjectIds: ['p1', 'p2'], nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] } } });
    expect(document.querySelector('[data-try-row]')).not.toBeNull();
    expect(document.querySelector('[data-new-chat-in="p1"]')).toBeNull();
    expect(document.querySelector('[data-new-chat-in="p2"]')).not.toBeNull();
  });
});
