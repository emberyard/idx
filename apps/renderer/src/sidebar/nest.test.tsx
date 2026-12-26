import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORDS } from '#config';
import { LEAD } from '@idx/protocol/config-lead';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { TryRows, laneNames } from '../compare/TryRows';
import { currentTryId, resetTryHide, setTryRuns } from '../compare/tryHide';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { parseNestFolds, usePrefs } from '../theme/prefs';
import { childStatus, nestDefaultOpen, nestDot, nestedUnder, nestOpen, setNestFold, setWorkerLinks, workersUnder } from './nest';
import { BackgroundEngines } from '../app/BackgroundEngines';
import { Sidebar } from './Sidebar';

// IDX-1329: a lead chat's workers and a try's runs are listed under their parent, one level in, with a fold, a count and a rolled-up dot.
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'atlas', kind: 'repo', path: '/code/atlas', lastOpenedAt: 30, quick: false }),
  p2: makeProject({ id: 'p2', name: 'lumen', kind: 'repo', path: '/code/lumen', lastOpenedAt: 20, quick: false }),
};
const base = {
  lead: makeSession({ id: 'lead', projectId: 'p1', title: 'Ship the rate limiter' }),
  w1: makeSession({ id: 'w1', projectId: 'p1', title: 'Write the limiter tests' }),
  w2: makeSession({ id: 'w2', projectId: 'p1', title: 'Update the API docs with the new limit headers and examples' }),
  other: makeSession({ id: 'other', projectId: 'p1', title: 'Profile the slow endpoint' }),
};
const links = [{ childId: 'c2', mainId: 'lead', sessionId: 'w2' }, { childId: 'c1', mainId: 'lead', sessionId: 'w1' }];
const none = { has: () => false };
const state = (sessions: Record<string, ReturnType<typeof makeSession>> = base) => ({ ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'other' }, view: 'chat' as const });
const host = (rows = links) => createFakeHost({ 'orchestration.links': () => ({ rows }) });
const chatRow = (id: string) => document.querySelector<HTMLElement>(`[data-chat-row="${id}"]`);
const nestOf = (id: string) => document.querySelector<HTMLElement>(`[data-nest-list="${id}"]`);
/** The rows drawn under a parent (ticket 1894: the fold line stays when folded). */
const rowsUnder = (id: string) => nestOf(id)?.querySelector('[data-chat-row], [data-try-lane]') ?? null;
/** ticket 2053: a lead chat's fold is its row's second hover action; a try still has its own fold line. */
const toggle = (id: string) => (chatRow(id)?.querySelector<HTMLElement>('[data-testid="row-helpers"]') ?? document.querySelector<HTMLElement>(`[data-nest-toggle="${id}"]`))!;

/** ticket 1191: hover text is the kit tooltip now (no browser title): point at the element and read the tooltip it names. */
async function hoverTip(el: Element): Promise<string> {
  fireEvent.pointerEnter(el);
  // One tooltip per window; a cut title carries its full text as aria-description, so it adds no aria-describedby.
  await waitFor(() => expect(document.querySelector('[role="tooltip"]')).not.toBeNull(), { timeout: 3000 });
  return document.querySelector('[role="tooltip"]')?.textContent ?? '';
}

describe('IDX-1329 the nesting rules (pure)', () => {
  it('a worker is listed under its lead; pinned, sectioned, a missing lead or another project keep it a row of its own', () => {
    setWorkerLinks(links);
    const f = { sessions: base, pendingArchive: {} };
    expect(nestedUnder(base.w1, f, none)).toBe('lead');
    expect(nestedUnder(base.other, f, none)).toBeNull();
    expect(workersUnder('lead', f, none).map((x) => x.id)).toEqual(['w1', 'w2']); // oldest first
    expect(nestedUnder({ ...base.w1, pinned: true }, f, none)).toBeNull();
    expect(nestedUnder(base.w1, f, { has: (id) => id === 'w1' })).toBeNull();
    expect(nestedUnder(base.w1, { sessions: { ...base, lead: { ...base.lead, pinned: true } }, pendingArchive: {} }, none)).toBe('lead'); // a pinned lead keeps its workers
    expect(nestedUnder(base.w1, { sessions: { ...base, lead: { ...base.lead, archived: true } }, pendingArchive: {} }, none)).toBeNull();
    expect(nestedUnder(base.w1, { sessions: { ...base, lead: { ...base.lead, projectId: 'p2' } }, pendingArchive: {} }, none)).toBeNull();
    expect(nestedUnder(base.w1, { sessions: base, pendingArchive: { lead: true } }, none)).toBeNull();
  });
  it('opens by default while a row under it runs or needs the person, closed otherwise; a click wins either way', () => {
    expect(nestDefaultOpen(['quiet', 'quiet'])).toBe(false);
    expect(nestDefaultOpen(['quiet', 'working'])).toBe(true);
    expect(nestDefaultOpen(['needs'])).toBe(true);
    expect(nestDefaultOpen(['failed'])).toBe(false);
    expect(nestOpen(false, ['working'])).toBe(false);
    expect(nestOpen(true, ['quiet'])).toBe(true);
    expect(nestOpen(undefined, ['quiet'])).toBe(false);
  });
  it('the folded parent carries one mark: needs you beats failed, nothing otherwise', () => {
    expect(nestDot(['failed', 'needs', 'working'])).toBe('needs');
    expect(nestDot(['quiet', 'failed'])).toBe('failed');
    expect(nestDot(['working', 'quiet', 'quiet'])).toBeNull();
    // "needs" is the one Needs you rule: a pending request counts even while the status is still idle.
    expect(childStatus(base.w1, { attention: [], permissions: { w1: [{ id: 'q', tool: 'Bash', ts: 1 } as never] } })).toBe('needs');
    expect(childStatus({ ...base.w1, status: 'error' }, { attention: [] })).toBe('failed');
    expect(childStatus({ ...base.w1, status: 'done' }, { attention: [] })).toBe('quiet');
  });
  it('the fold is a saved preference: it survives a reload, bad values are dropped and only the newest are kept', () => {
    setNestFold('lead', false);
    setNestFold('try1', true);
    const stored = JSON.parse(JSON.stringify(usePrefs.getState().nestFolds)) as unknown;
    expect(parseNestFolds(stored)).toEqual({ lead: false, try1: true });
    expect(parseNestFolds({ a: 'yes', b: true, c: 1 })).toEqual({ b: true });
    expect(parseNestFolds(null)).toEqual({});
    const many = Object.fromEntries(Array.from({ length: LEAD.nest.foldsMax + 5 }, (_, i) => [`k${i}`, true]));
    const kept = Object.keys(parseNestFolds(many));
    expect(kept).toHaveLength(LEAD.nest.foldsMax);
    expect(kept.at(-1)).toBe(`k${LEAD.nest.foldsMax + 4}`);
  });
});

describe('IDX-1329 workers under their lead in the sidebar', () => {
  it('lists the workers under the lead with a guide and an elbow each, a fold button and a count on the lead row; never level with the lead', async () => {
    const sessions = { ...base, w1: { ...base.w1, status: 'working' as const } };
    const { user } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(), state: state(sessions) });
    await waitFor(() => expect(nestOf('lead')).not.toBeNull());
    const nest = nestOf('lead')!;
    expect([...nest.querySelectorAll('[data-chat-row]')].map((r) => r.getAttribute('data-chat-row'))).toEqual(['w1', 'w2']);
    expect(document.querySelectorAll('[data-chat-row="w1"]')).toHaveLength(1); // listed once, under the lead
    expect(chatRow('lead')!.nextElementSibling).toBe(nest); // right under the lead, and not inside its row: a hover on a worker is not a hover on the lead
    expect(chatRow('lead')!.contains(nest)).toBe(false);
    // ticket 2053: no line of its own any more: one guide and elbow per helper; the lead's row says how many at its right.
    expect(nest.querySelectorAll('[data-nest-guide]')).toHaveLength(2);
    expect(nest.querySelectorAll('[data-nest-elbow]')).toHaveLength(2);
    expect(chatRow('lead')!.querySelector('[data-row-meta] [data-nest-count]')).toHaveTextContent(LEAD.nest.countLabel(2));
    expect(toggle('lead')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle('lead')).toHaveAccessibleName(LEAD.nest.hide(2));
    expect(chatRow('other')!.querySelector('[data-testid="row-helpers"]')).toBeNull();
    expect(chatRow('other')!.querySelector('[data-nest-count]')).toBeNull();
    // The title is not cut in the markup, and the full title is the hover text of a cut one.
    expect(screen.getByText(base.w2.title)).toBeInTheDocument();
    await user.click(toggle('lead'));
    expect(rowsUnder('lead')).toBeNull();
    expect(chatRow('w1')).toBeNull();
    expect(toggle('lead')).toHaveAccessibleName(LEAD.nest.show(2));
    expect(usePrefs.getState().nestFolds).toEqual({ lead: false });
  });
  it('is closed when every worker is finished, opens on a click, and the choice is remembered over the default', async () => {
    const { user, store } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(), state: state({ ...base, w1: { ...base.w1, status: 'done' as const } }) });
    await waitFor(() => expect(chatRow('lead')?.querySelector('[data-nest-count]')).toBeTruthy());
    expect(rowsUnder('lead')).toBeNull();
    expect(toggle('lead')).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle('lead'));
    expect(rowsUnder('lead')).not.toBeNull();
    expect(usePrefs.getState().nestFolds.lead).toBe(true);
    act(() => { setNestFold('lead', false); });
    act(() => store.setState({ sessions: { ...base, w1: { ...base.w1, status: 'working' as const } } }));
    expect(rowsUnder('lead')).toBeNull(); // the person closed it: a worker starting does not open it again
  });
  it('a worker that needs the person or failed marks its own row, and the folded lead carries that mark with words', async () => {
    usePrefs.setState({ nestFolds: { lead: true } });
    const needs = { ...base, w1: { ...base.w1, status: 'needs_you' as const }, w2: { ...base.w2, status: 'error' as const } };
    const { store } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(), state: state(needs) });
    await waitFor(() => expect(nestOf('lead')).not.toBeNull());
    expect(chatRow('w2')!.querySelector('[data-row-mark-kind="failed"]')).not.toBeNull();
    expect(chatRow('lead')!.querySelector('[data-row-mark]')).toBeNull(); // open: each worker says it on its own row
    act(() => { setNestFold('lead', false); });
    const dot = chatRow('lead')!.querySelector('[data-row-mark] [data-row-mark-kind="needs"]')!;
    expect(dot).not.toBeNull();
    expect(dot).toHaveTextContent(WORDS.state.needs);
    expect(chatRow('lead')!.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining(LEAD.needsYouTitle));
    expect(await hoverTip(dot)).toContain(LEAD.needsYouTitle);
    act(() => store.setState({ sessions: { ...needs, w1: { ...needs.w1, status: 'done' as const } } }));
    const failed = chatRow('lead')!.querySelector('[data-row-mark-kind="failed"]')!;
    expect(failed).toHaveTextContent(WORDS.state.failed);
    expect(chatRow('lead')!.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining(LEAD.failedTitle));
    act(() => store.setState({ sessions: { ...needs, w1: { ...needs.w1, status: 'done' as const }, w2: { ...needs.w2, status: 'done' as const } } }));
    expect(chatRow('lead')!.querySelector('[data-row-mark]')).toBeNull();
  });
  it('without a link from the host every chat is a row of its own', async () => {
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host([]), state: state() });
    await waitFor(() => expect(chatRow('w1')).not.toBeNull());
    expect(document.querySelector('[data-nest-list]')).toBeNull();
    expect(document.querySelector('[data-nest-toggle], [data-testid="row-helpers"]')).toBeNull();
  });
});

describe('IDX-1329 nesting of a pinned lead, in a window of one project, and the hover text', () => {
  const taskLinks = [{ childId: 'c2', mainId: 'lead', sessionId: 'w2', task: 'Update the API docs with the new limit headers and examples, and link them from the README' }, { childId: 'c1', mainId: 'lead', sessionId: 'w1' }];
  it('a pinned lead keeps its workers under it, in its project, and they are listed once', async () => {
    const sessions = { ...base, lead: { ...base.lead, pinned: true }, w1: { ...base.w1, status: 'working' as const } };
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(), state: state(sessions) });
    await waitFor(() => expect(nestOf('lead')).not.toBeNull());
    const pinned = document.querySelector('[data-project-row="p1"]')!;
    expect(pinned.contains(chatRow('lead'))).toBe(true);
    expect(pinned.contains(nestOf('lead'))).toBe(true);
    expect(document.querySelectorAll('[data-chat-row="w1"]')).toHaveLength(1);
    expect(toggle('lead')).toHaveAttribute('aria-expanded', 'true');
  });
  it('a window of one project nests the same way', async () => {
    const sessions = { ...base, w1: { ...base.w1, status: 'working' as const } };
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(), state: { ...state(sessions), dedicatedProjectId: 'p1', windowProjectIds: ['p1'] } });
    await waitFor(() => expect(nestOf('lead')).not.toBeNull());
    expect(document.querySelector('nav[aria-label="Sidebar"]')).toHaveAttribute('data-window-role', 'project'); // its own window: no project line above the chats
    expect(document.querySelector('[data-this-project-row]')).toBeNull();
    expect([...nestOf('lead')!.querySelectorAll('[data-chat-row]')].map((r) => r.getAttribute('data-chat-row'))).toEqual(['w1', 'w2']);
    expect(document.querySelectorAll('[data-chat-row="w2"]')).toHaveLength(1);
    expect(toggle('lead')).toHaveAccessibleName(LEAD.nest.hide(2));
  });
  it('a worker row\'s hover text is the whole task, not the title the host cut', async () => {
    const sessions = { ...base, w1: { ...base.w1, status: 'working' as const }, w2: { ...base.w2, title: 'Update the API docs with the new limit headers and exampl…' } };
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client: host(taskLinks), state: state(sessions) });
    await waitFor(() => expect(nestOf('lead')).not.toBeNull());
    // ticket 1496 (H1): the whole task first, then when the chat was last active.
    const tip = await hoverTip(chatRow('w2')!.querySelector('[data-row-title]')!);
    expect(tip.startsWith(`${taskLinks[0]!.task} · Last activity `)).toBe(true);
    expect(chatRow('w2')!.querySelector('[data-row-title]')).toHaveAttribute('aria-description', expect.stringMatching(/ · Last activity /));
  });
});

describe('IDX-1329 a try opens into its runs', () => {
  const profiles = [makeProfile({ id: 'acc1', label: 'Work', provider: 'claude' })];
  const lanes = {
    l1: makeSession({ id: 'l1', projectId: 'p1', title: 'Try 1/3: explain', kind: 'claude', status: 'working' }),
    l2: makeSession({ id: 'l2', projectId: 'p1', title: 'Try 2/3: explain', kind: 'gemini' }),
    l3: makeSession({ id: 'l3', projectId: 'p1', title: 'Try 3/3: explain', kind: 'claude', status: 'needs_you' }),
  };
  const tries = () => setTryRuns([{ id: 'r1', projectId: 'p1', task: 'Explain the flag', lanes: 3, laneSessionIds: ['l1', 'l2', 'l3'], archived: false, keptLane: null, needsYou: false }]);
  it('names each run by its agent, numbered only when an agent runs twice', () => {
    expect(laneNames([lanes.l1, lanes.l2, lanes.l3], profiles)).toEqual(['Claude · 1', 'Gemini', 'Claude · 2']);
    expect(laneNames([lanes.l1, lanes.l2], profiles)).toEqual(['Claude', 'Gemini']);
  });
  it('lists the runs under the try; a run opens its chat, the try opens the compare page; folded, the try carries the mark', async () => {
    tries();
    const client = createFakeHost({});
    const { user, store } = renderWithIdx(<TryRows projectId="p1" />, { client, state: { ...state(lanes), profiles } as never });
    const nest = nestOf('r1')!;
    expect(nest).not.toBeNull();
    expect([...nest.querySelectorAll('[data-try-lane]')].map((r) => r.getAttribute('data-try-lane'))).toEqual(['l1', 'l2', 'l3']);
    expect(nest.textContent).toContain('Claude · 1');
    expect(nest.textContent).toContain('Gemini');
    expect(nest.textContent).not.toMatch(/Try \d\/\d/);
    expect(document.querySelector('[data-try-ways]')?.textContent).toBe(TRY_N_WAYS.copy.ways(3));
    expect(toggle('r1')).toHaveAccessibleName(TRY_N_WAYS.copy.lanesHide(3));
    await user.click(screen.getByRole('button', { name: TRY_N_WAYS.copy.laneOpen('Gemini') }));
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('l2'));
    expect(currentTryId()).toBeNull();
    await user.click(screen.getByText('Explain the flag'));
    expect(currentTryId()).toBe('r1');
    await user.click(toggle('r1'));
    expect(rowsUnder('r1')).toBeNull();
    expect(document.querySelector('[data-try-row="r1"]')).toHaveAttribute('data-nest-dot', 'needs');
    expect(usePrefs.getState().nestFolds.r1).toBe(false);
    resetTryHide();
  });
});
