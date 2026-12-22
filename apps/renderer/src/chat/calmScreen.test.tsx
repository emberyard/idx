import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { LABS } from '#config';
import type { Message, Part } from '../host/rpc';
import { setCalmForTest, wayBackOpen } from '../store/calmScreen';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CalmTurn } from './CalmTurn';
import { cardTakesRoom } from './useCardShown';
import { calmRows, calmTurns, type CalmItem, type TurnFoldItem } from './calmTurns';
import { groupAgents } from './longChat';
import { buildTimeline } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

/** ticket 1877: the calmer main screen, on and off. */
const use = (id: string, command: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command } });
const result = (id: string, output: string, isError = false): Part => ({ type: 'tool_result', id, output, isError });
const m = (id: string, role: Message['role'], parts: Part[], ts: number): Message => makeMessage({ id, sessionId: 's1', role, parts, ts });
const finished = (opts: { rerun?: boolean } = {}): Message[] => [
  m('u1', 'user', [textPart('fix the total')], 1000),
  m('a1', 'assistant', [textPart('Looking first.'), use('t1', 'pnpm test')], 2000),
  m('r1', 'tool', [result('t1', 'Tests: 1 failed', true)], 3000),
  m('a2', 'assistant', [use('t2', opts.rerun ? 'pnpm test' : 'ls')], 4000),
  m('r2', 'tool', [result('t2', 'ok')], 5000),
  m('a3', 'assistant', [textPart('The total is right now.')], 6000),
  m('turn:1', 'system', [{ type: 'worked', durationMs: 134_000, toolCount: 2 }], 7000),
];
const turns = (msgs: Message[], working = false): CalmItem[] => calmTurns(groupAgents(buildTimeline(msgs, working)), { working });
const foldOf = (rows: CalmItem[]): TurnFoldItem => rows.find((r): r is TurnFoldItem => r.kind === 'turn-fold')!;

describe('calmTurns', () => {
  it('a finished turn is its line, then the answer', () => {
    const rows = turns(finished());
    expect(rows.map((r) => r.kind)).toEqual(['user', 'turn-fold', 'text']);
    const f = foldOf(rows);
    expect(f.ms).toBe(134_000);
    expect(f.steps).toBe(2);
    expect(f.failed).toBe(1);
    expect(f.inView).toHaveLength(1);
    expect(calmRows(f).some((r) => r.kind === 'text' && r.text === 'Looking first.')).toBe(true);
  });
  it('a failed step that a later run fixed is not shown as failed', () => {
    const f = foldOf(turns(finished({ rerun: true })));
    expect(f.failed).toBe(0);
    expect(f.inView).toHaveLength(0);
  });
  it('a later turn that passes the same step clears the failure too', () => {
    const rows = turns([...finished(), m('u2', 'user', [textPart('again')], 8000), m('a4', 'assistant', [use('t3', 'pnpm test')], 9000), m('r3', 'tool', [result('t3', 'ok')], 10_000), m('a5', 'assistant', [textPart('Passes.')], 11_000)]);
    expect(foldOf(rows).failed).toBe(0);
  });
  const two = (first: string, second: string, output: { isError?: boolean; background?: boolean } = {}): TurnFoldItem => foldOf(turns([
    m('u1', 'user', [textPart('fix it')], 1000),
    m('a1', 'assistant', [use('t1', first)], 2000),
    m('r1', 'tool', [result('t1', '1 failed', true)], 3000),
    m('a2', 'assistant', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: second, ...(output.background ? { run_in_background: true } : {}) } }], 4000),
    m('r2', 'tool', [result('t2', 'ok', output.isError ?? false)], 5000),
    m('a3', 'assistant', [textPart('Done.')], 6000),
  ]));
  it.each([
    ['pnpm vitest run src/orders', 'pnpm vitest run src/cart src/orders'],
    ['pnpm vitest run src/orders/a.test.ts', 'pnpm vitest run src/orders/'],
    ['pnpm vitest src/orders', 'pnpm vitest'],
    ['pnpm test src/orders', 'pnpm test'],
  ])('a later test run that covers the failed one clears it: %s, then %s', (first, second) => {
    expect(two(first, second).failed).toBe(0);
    expect(two(first, second).inView).toHaveLength(0);
  });
  it.each([
    ['pnpm vitest run src/orders', 'pnpm vitest run src/cart'],
    ['pnpm vitest run', 'pnpm vitest run src/orders'],
    ['pnpm vitest run src/orders', 'pnpm vitest run src/ord'],
    ['pnpm vitest run src/orders', 'pnpm vitest run -t total'],
    ['pnpm vitest run src/orders', 'pnpm jest'],
    ['pnpm vitest run src/orders', 'pnpm vitest run | tail -5'],
    ['cd web && pnpm vitest run src/orders', 'pnpm vitest run'],
    ['pnpm build', 'pnpm build --filter web'],
  ])('a failure that cannot be shown fixed stays: %s, then %s', (first, second) => {
    expect(two(first, second).failed).toBe(1);
  });
  it('a later run that fails too, or one only started in the background, fixes nothing', () => {
    expect(two('pnpm vitest run src/orders', 'pnpm vitest run', { isError: true }).failed).toBe(2);
    expect(two('pnpm vitest run src/orders', 'pnpm vitest run', { background: true }).failed).toBe(1);
  });
  it('a running turn keeps its words in the flow, and a message sent into it does not close it', () => {
    const live = finished().slice(0, 5);
    const rows = turns(live, true);
    expect(rows.map((r) => r.kind)).toEqual(['user', 'text', 'turn-fold']);
    expect(foldOf(rows)).toMatchObject({ running: true, live: true, ms: null });
    const queued = turns([...live, makeMessage({ id: 'q', sessionId: 's1', role: 'user', parts: [textPart('also')], ts: 5500, queued: true } as never)], true);
    expect(foldOf(queued)).toMatchObject({ running: true, live: true });
  });
  it('a stopped turn with no answer folds its steps and keeps its last words', () => {
    const rows = turns(finished().slice(0, 5));
    expect(rows.map((r) => r.kind)).toEqual(['user', 'turn-fold', 'text']);
    expect(foldOf(rows).running).toBe(false);
  });
  it('a turn held for a reader further up keeps the running layout', () => {
    const id = foldOf(turns(finished().slice(0, 5), true)).id;
    const rows = calmTurns(groupAgents(buildTimeline(finished(), false)), { working: false, held: new Set([id]) });
    expect(rows.map((r) => r.kind)).toEqual(['user', 'text', 'turn-fold', 'text']);
  });
  it('a question the agent asked stays in view', () => {
    const msgs = [
      m('u1', 'user', [textPart('go')], 1000),
      m('a1', 'assistant', [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [{ question: 'Which one?' }] } }], 2000),
      m('r1', 'tool', [result('q', 'The first')], 3000),
      m('a2', 'assistant', [textPart('Done.')], 4000),
    ];
    expect(foldOf(turns(msgs)).inView).toHaveLength(1);
  });
});

const session = makeSession({ id: 's1', projectId: 'p1', status: 'idle' });
const state = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', sessions: { s1: session }, activeSessionByProject: { p1: 's1' }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, ...extra,
});

describe('the thread with Calmer screen', () => {
  it('Off: no turn line', () => {
    setCalmForTest(false);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(finished()) });
    expect(document.querySelector('[data-turn-fold]')).toBeNull();
    expect(screen.getByText('Looking first.')).toBeInTheDocument();
  });
  it('On: one named button; it opens to every row; the failed step is in view while closed', async () => {
    setCalmForTest(true);
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(finished()) });
    const line = screen.getByRole('button', { name: /Worked for ?2m 14s · 2 steps ?· 1 failed/ });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Looking first.')).toBeNull();
    expect(document.querySelector('[data-turn-in-view]')).not.toBeNull();
    expect(screen.getByText('The total is right now.')).toBeInTheDocument();
    await user.click(line);
    expect(screen.getByText('Looking first.')).toBeInTheDocument();
  });
  it('On: a search hit inside a closed turn opens it', async () => {
    setCalmForTest(true);
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(finished()) });
    expect(screen.queryByText('Looking first.')).toBeNull();
    act(() => { store.setState({ transcriptTarget: { sessionId: 's1', messageId: 'a1', nonce: 1 } }); });
    expect(await screen.findByText('Looking first.')).toBeInTheDocument();
    expect(document.querySelector('[data-inner-row][data-revealed]')).not.toBeNull();
  });
  it('On: an approval waiting is outside the closed turn', () => {
    setCalmForTest(true);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(finished(), { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const card = document.querySelector('[data-permission-id], [data-permission-card]') ?? screen.getByRole('button', { name: /allow/i });
    expect(card.closest('[data-turn-steps]')).toBeNull();
  });
});

describe('the way back', () => {
  it('is offered for the first days only, and only while the screen is on', () => {
    const now = Date.now();
    expect(wayBackOpen(true, null, now)).toBe(false);
    expect(wayBackOpen(true, now - 86_400_000, now)).toBe(true);
    expect(wayBackOpen(false, now - 86_400_000, now)).toBe(false);
    expect(wayBackOpen(true, now - CALM_SCREEN.wayBackDays * 86_400_000, now)).toBe(false);
  });
  it('the switch is a Labs row that ships On', () => {
    expect(LABS.features.find((f) => f.id === CALM_SCREEN.labId)).toMatchObject({ ships: 'on' });
  });
});

describe('ticket 1872: the running turn keeps its step toggle whole beside the live line', () => {
  it('the toggle never shrinks, so a long "No activity" line wraps instead of squeezing it to "1 s..."', () => {
    const item = { ...foldOf(turns(finished())), running: true };
    renderWithIdx(<CalmTurn item={item} sessionId="s1" live={<span>No activity for 1m 31s</span>} row={() => null} />);
    expect(document.querySelector('[data-turn-fold=live]')).toHaveClass('shrink-0');
  });
});

describe('ticket 1872: the summary card never sits on the text', () => {
  const { besideFrom, noPadFrom } = CALM_SCREEN.card;
  it('takes room beside a narrow column, and at any width when the chat width is Full (no free space at the sides)', () => {
    expect(cardTakesRoom(besideFrom, 'standard')).toBe(true);
    expect(cardTakesRoom(noPadFrom, 'wide')).toBe(false);
    expect(cardTakesRoom(noPadFrom + 2000, 'full')).toBe(true);
    expect(cardTakesRoom(besideFrom - 1, 'full')).toBe(false); // the card is one line above the chat, not beside it
  });
});

