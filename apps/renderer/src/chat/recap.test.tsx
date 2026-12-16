import { screen, waitFor } from '@testing-library/react';
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_ACTIONS, END_OF_TURN, REOPEN_COST, RECAP } from '#config';
import type { ChatRecap, LabsSnapshot } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { changedDetail, costHint, handoffMessage, plainLine, recapLead, recapLines, recapView, replyExcerpt, shouldShowRecap, tokenWords } from './recap';
import { latestSummary, RecapCard, recapState } from './RecapCard';
import type { TurnInfo } from '../store/turn';

/** ticket 705 O1: the recap card (quotes only), the hand-off text and the cost line. */

const PR = 12345;
const PR_URL = `https://github.com/o/r/pull/${PR}`;
const facts = (o: Partial<ChatRecap> = {}): ChatRecap => ({
  sessionId: 's1', kind: 'claude', firstAsks: ['ok', 'Build the IDX-702 labels'], lastAsks: ['Build the IDX-702 labels', 'now open the PR', 'thanks'],
  lastReply: 'Opened the PR.\n\n```ts\ncode\n```\nCI is green.\nThird line.', files: { count: 2, add: 6, del: 2, paths: ['a.ts', 'b.ts'] },
  ticket: 'IDX-702', pr: { url: PR_URL, number: PR, merged: true, mergedAt: 1 }, contextTokens: 210_000, compacted: false,
  transcriptPath: '/home/.claude/projects/x/s.jsonl', messageCount: 12, ...o,
});
const HOUR = 3_600_000;
const MIN = 60_000;

afterEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('recap words (pure)', () => {
  it('a token count that rounds to 1000 thousand is a million', () => {
    expect(tokenWords(999_500)).toBe('1M');
    expect(tokenWords(182_000)).toBe('182k');
    expect(tokenWords(1_240_000)).toBe('1.2M');
  });
  it('quotes the first and last real asks (replies like ok left out), the reply first lines without code, counts', () => {
    const v = recapView(facts());
    expect(v.started).toBe('Build the IDX-702 labels');
    expect(v.lastAsked).toBe('now open the PR');
    expect(v.lastReply).toBe('Opened the PR. CI is green.');
    expect(v.files).toBe(RECAP.copy.files(2, 6, 2));
    expect(v.pr).toEqual({ url: PR_URL, label: `#${PR}`, merged: true });
    const lines = recapLines(v, { changed: changedDetail(facts()) });
    expect(lines.map((l) => l.id)).toEqual(['changed', 'decisions']);
    expect(lines.find((l) => l.id === 'changed')?.text).toBe(RECAP.copy.files(2, 6, 2));
    expect(lines.find((l) => l.id === 'changed')?.hover).toBe('b.ts, a.ts');
    expect(lines.find((l) => l.id === 'decisions')?.text).toBe(`IDX-702 · #${PR} ${RECAP.copy.merged}`);
    expect(recapView(facts({ lastAsks: ['Build the IDX-702 labels'] })).lastAsked).toBeNull();
    expect(Array.from(replyExcerpt('x'.repeat(RECAP.replyChars * 2))).length).toBeLessThanOrEqual(RECAP.replyChars);
  });
  it('ticket 925: quoted lines are plain words: a table never leaks pipes, marks give way to their text', () => {
    const reply = 'Everything for **dev** is up:\n\n| Service | State |\n|---|---|\n| api | `running` |\n\n- See [the logs](https://x.y/z) for details.';
    const v = recapView(facts({ lastReply: reply }));
    expect(v.lastReply).toBe('Everything for dev is up: See the logs for details.');
    expect(v.lastReply).not.toContain('|');
    expect(plainLine('### **Done:** `pnpm test` passes')).toBe('Done: pnpm test passes');
    expect(plainLine('| a | b |')).toBe('');
    expect(plainLine('|:--|--:|')).toBe('');
  });
  it('ticket 925: a last message with no words ("??") is not an open item (the hand-off reads lastAsked)', () => {
    expect(recapView(facts({ lastAsks: ['Build the IDX-702 labels', '??'] })).lastAsked).toBeNull();
  });
  it('ticket 1409: the card lines never quote the person or the reply: only counts and names; the lead is a status', () => {
    const owner = facts({ lastAsks: ['research online if someone have tried this thing valuations'], lastReply: 'Yes, people have tried.', ticket: null, pr: null,
      files: { count: 21, add: 1998, del: 275, paths: Array.from({ length: 21 }, (_, i) => `docs/f${i}.md`) } });
    const lines = recapLines(recapView(owner), { changed: changedDetail(owner) });
    const all = lines.map((l) => `${l.label} ${l.text}`).join(' ');
    expect(all).not.toContain('research online');
    expect(all).not.toContain('people have tried');
    expect(lines.map((l) => l.id)).toEqual(['changed']);
    expect(lines[0]!.label).toBe(RECAP.copy.changedInChat);
    expect(lines[0]!.text).toBe('21 files · +1,998 −275');
    expect(lines[0]!.hover).toBe(RECAP.copy.changedNames(Array.from({ length: 10 }, (_, i) => `f${20 - i}.md`), 11));
    expect(recapLead(null)).toBeNull();
    expect(recapLead(RECAP.copy.finished)).toBe(RECAP.copy.finished);
    expect(recapLines(recapView(facts({ files: { count: 0, add: 0, del: 0, paths: [] }, ticket: null, pr: null })), { changed: null })).toEqual([]);
  });
  it('ticket 925: State uses the one status vocabulary: Finished for a finished reply, Needs you only for a blocker, Error for an error, nothing when idle', () => {
    const t = (turn: TurnInfo['turn'], cause: TurnInfo['cause'], text = 'x') => ({ turn, cause, agent: 'claude', basis: 'exact', text, flagged: false, remindAt: null, reminderDue: false }) as TurnInfo;
    expect(recapState(t('you', 'finished', 'Claude finished. The next move is yours.'), true)).toBe(RECAP.copy.finished);
    expect(recapState(t('you', 'finished'), true)).not.toContain('Needs you');
    expect(recapState(t('you', 'approval', 'Claude is waiting for your approval.'), true)).toBe('Needs you · Claude is waiting for your approval.');
    expect(recapState(t('you', 'error', 'Claude stopped with an error.'), true)).toMatch(/^Error · /);
    expect(recapState(t('idle', 'error', 'Claude stopped with an error.'), true)).toMatch(/^Error · /);
    expect(recapState(t('idle', 'nothing'), true)).toBeNull();
  });
  it('shows only for an idle chat with something said, not working, switch on', () => {
    const base = { on: true, minutes: null, idleAtOpenMs: (RECAP.idleMinutes + 1) * MIN, working: false, hasMessages: true };
    expect(shouldShowRecap(base)).toBe(true);
    expect(shouldShowRecap({ ...base, idleAtOpenMs: (RECAP.idleMinutes - 1) * MIN })).toBe(false);
    expect(shouldShowRecap({ ...base, minutes: RECAP.idleMinutes * 2 })).toBe(false);
    expect(shouldShowRecap({ ...base, working: true })).toBe(false);
    expect(shouldShowRecap({ ...base, hasMessages: false })).toBe(false);
    expect(shouldShowRecap({ ...base, on: false })).toBe(false);
  });
  it('cost hint: cold and big = fresh first; unknown stays unknown', () => {
    expect(costHint(facts(), 2 * HOUR, 'Claude')).toEqual({ line: REOPEN_COST.copy.cold('210k'), freshPrimary: true, known: true });
    expect(costHint(facts(), 10 * MIN, 'Claude').freshPrimary).toBe(false);
    expect(costHint(facts({ contextTokens: 90_000 }), 2 * HOUR, 'Claude').freshPrimary).toBe(false);
    expect(costHint(facts({ contextTokens: null }), 2 * HOUR, 'Gemini')).toEqual({ line: REOPEN_COST.copy.unknown('Gemini'), freshPrimary: false, known: false });
  });
  it('hand-off: quotes, transcript path, ticket, PR, files; no paraphrase', () => {
    const t = handoffMessage(facts(), { id: 's1', title: 'Labels' });
    expect(t).toContain(RECAP.copy.handoff.from('Labels', 's1'));
    expect(t).toContain(RECAP.copy.handoff.transcript('/home/.claude/projects/x/s.jsonl'));
    expect(t).toContain('> Build the IDX-702 labels');
    expect(t).toContain('> now open the PR');
    expect(t).toContain(RECAP.copy.handoff.pr(PR_URL, true));
    expect(t).toContain('a.ts, b.ts');
    const mine = handoffMessage(facts(), { id: 's1', title: 'Labels' }, { 'template:handoff.heading': 'MY HEADING', 'template:handoff.next': 'MY NEXT' });
    expect(mine.startsWith('MY HEADING\n')).toBe(true);
    expect(mine).toContain('MY NEXT');
    expect(mine).not.toContain(RECAP.copy.handoff.heading);
    expect(handoffMessage(facts({ transcriptPath: null }), { id: 's1', title: 'L' })).toContain(RECAP.copy.handoff.noTranscript);
  });
});

describe('RecapCard', () => {
  const setup = (o: { idleMs: number; labs?: LabsSnapshot; f?: ChatRecap; status?: 'done' | 'idle' }) => {
    const now = Date.now();
    const s = makeSession({ id: 's1', projectId: 'p1', lastEventAt: now - o.idleMs, lastActivityAt: now - o.idleMs, ...(o.status ? { status: o.status } : {}) });
    if (o.labs) useLabsStore.setState({ snapshot: o.labs, load: 'ready' });
    const client = createFakeHost({ 'session.recap': () => o.f ?? facts() });
    return renderWithIdx(<RecapCard sessionId="s1" />, {
      client,
      state: { sessions: { s1: s }, messages: { s1: [makeMessage({ role: 'user', parts: [textPart('hi')] })] }, profiles: [makeProfile()] },
    });
  };
  const lab = (state: 'on' | 'off'): LabsSnapshot => ({ features: [{ id: REOPEN_COST.labId, name: 'Reopen cost hint', what: 'w', writes: 'w', since: '0.1.57', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null }] });
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  it('ticket 1409: the card leads with a status, puts the idle time in the header and quotes nothing', async () => {
    setup({ idleMs: 2 * HOUR, status: 'done', f: facts({ lastReply: 'Shipped **labels** in `RecapCard.tsx`:\n| File | State |\n|---|---|' }) });
    const card = await screen.findByRole('region', { name: RECAP.copy.title });
    await waitFor(() => expect(card.querySelector('[data-recap-lead]')).toHaveTextContent(RECAP.copy.finished));
    expect(card.querySelector('[data-recap-idle]')).toHaveTextContent(RECAP.copy.idleFor('2h'));
    expect(card).not.toHaveTextContent('Shipped');
    expect(card).not.toHaveTextContent('now open the PR');
    expect(card.querySelector('[data-recap-row="done"], [data-recap-row="open"], [data-recap-row="started"]')).toBeNull();
    expect(card.querySelector('[data-recap-row="changed"] dt')).toHaveTextContent(RECAP.copy.changedInChat);
  });

  it('ticket 1409: no known state = no lead line (missing data never claims nothing waits on you)', async () => {
    setup({ idleMs: 2 * HOUR, status: 'idle' });
    const card = await screen.findByRole('region', { name: RECAP.copy.title });
    expect(card.querySelector('[data-recap-lead]')).toBeNull();
  });

  it('shows the facts after the idle threshold, with Fresh first and the cost line; Continue hides it', async () => {
    const { user, client } = setup({ idleMs: 2 * HOUR });
    expect(await screen.findByRole('region', { name: RECAP.copy.title })).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.recap')).toBe(true);
    expect(screen.getByText(`IDX-702 · #${PR} ${RECAP.copy.merged}`)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual([RECAP.copy.fresh, RECAP.copy.continue, CHAT_ACTIONS.archive.label]);
    expect(document.querySelector('[data-recap-cost="known"]')).toHaveTextContent('210k');
    await user.click(screen.getByRole('button', { name: RECAP.copy.continue }));
    expect(screen.queryByRole('region', { name: RECAP.copy.title })).toBeNull();
  });

  it('a recently used chat shows nothing and asks the host nothing', async () => {
    const { client } = setup({ idleMs: 5 * MIN });
    await settle();
    expect(screen.queryByRole('region', { name: RECAP.copy.title })).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.recap')).toBe(false);
  });

  it('the switch in Settings turns it off', async () => {
    usePrefs.setState({ recapOn: false });
    const { client } = setup({ idleMs: 2 * HOUR });
    await settle();
    expect(client.calls.some((c) => c.method === 'session.recap')).toBe(false);
  });

  it('Labs cost hint on: a big cold chat makes Fresh with hand-off primary', async () => {
    setup({ idleMs: 2 * HOUR, labs: lab('on') });
    await screen.findByRole('region', { name: RECAP.copy.title });
    expect(screen.getAllByRole('button')[0]).toHaveTextContent(RECAP.copy.fresh);
    expect(document.querySelector('[data-recap-cost="known"]')).toHaveTextContent('210k');
  });

  it('Labs cost hint on, size not reported: Continue stays first and no size line shows', async () => {
    setup({ idleMs: 2 * HOUR, labs: lab('on'), f: facts({ kind: 'gemini', contextTokens: null }) });
    await screen.findByRole('region', { name: RECAP.copy.title });
    await waitFor(() => expect(screen.getAllByRole('button')[0]).toHaveTextContent(RECAP.copy.continue));
    expect(document.querySelector('[data-recap-cost]')).toBeNull();
    expect(screen.queryByText(REOPEN_COST.copy.unknown('Gemini'))).toBeNull();
  });

  it('Archive archives the chat and never snoozes it', async () => {
    const { user, client, store } = setup({ idleMs: 2 * HOUR });
    await user.click(await screen.findByRole('button', { name: CHAT_ACTIONS.archive.label }));
    await waitFor(() => expect(store.getState().pendingArchive.s1).toBe(true));
    expect(client.calls.some((c) => c.method === 'snooze.set')).toBe(false);
  });
});

// ticket 737 (Labs ▸ Simpler layout On): one card for where the chat stands: recap + the latest end-of-turn summary + the cost line (no switch).
describe('RecapCard, Simpler layout', () => {
  const summary = { id: 'm9-summary', summary: { fixed: [], failed: [{ id: 't1', label: 'pnpm test', reason: 'Exit code 1' }], running: [], steps: 9, durationMs: 120_000 } };
  const setup = (o: { idleMs: number; withSummary?: boolean }) => {
    const now = Date.now();
    const s = makeSession({ id: 's1', projectId: 'p1', lastEventAt: now - o.idleMs, lastActivityAt: now - o.idleMs });
    useLabsStore.setState({ snapshot: null, load: 'loading' }); // no answer yet = Simpler on
    const client = createFakeHost({ 'session.recap': () => facts() });
    return renderWithIdx(<RecapCard sessionId="s1" summary={o.withSummary ? summary : null} />, {
      client,
      state: { sessions: { s1: s }, messages: { s1: [makeMessage({ role: 'user', parts: [textPart('hi')] })] }, profiles: [makeProfile()] },
    });
  };
  it('the cost line shows without a Labs switch, the latest turn summary sits inside, and Archive replaces Done with this', async () => {
    const { user, client, store } = setup({ idleMs: 2 * HOUR, withSummary: true });
    await screen.findByRole('region', { name: RECAP.copy.title });
    expect(document.querySelector('[data-recap-cost="known"]')).toHaveTextContent('210k');
    expect(document.querySelector('[data-recap-card] [data-turn-summary][data-in-recap]')).toHaveTextContent('pnpm test');
    await user.click(screen.getByRole('button', { name: CHAT_ACTIONS.archive.label }));
    await waitFor(() => expect(store.getState().pendingArchive.s1).toBe(true));
  });
  it('a chat used a moment ago shows only the end-of-turn summary, in the same card; Continue hides it', async () => {
    const { user } = setup({ idleMs: 60_000, withSummary: true });
    expect(await screen.findByRole('region', { name: END_OF_TURN.copy.title })).toHaveAttribute('data-recap-summary-only');
    await user.click(screen.getByRole('button', { name: RECAP.copy.continue }));
    expect(screen.queryByRole('region', { name: END_OF_TURN.copy.title })).toBeNull();
  });
  it('latestSummary: only when nothing was sent after it', () => {
    const items = [{ kind: 'user', id: 'u1', text: 'x', images: [] }, { kind: 'summary', ...summary }] as Parameters<typeof latestSummary>[0];
    expect(latestSummary(items)?.id).toBe(summary.id);
    expect(latestSummary([...items, { kind: 'user', id: 'u2', text: 'y', images: [] }] as Parameters<typeof latestSummary>[0])).toBeNull();
  });
});

describe('IDX-1183 UX-21: the card belongs to its own chat', () => {
  function Switcher() {
    const [id, setId] = useState('s1');
    return <><button onClick={() => setId('s2')}>switch</button><button onClick={() => setId('s3')}>switch fresh</button><RecapCard sessionId={id} /></>;
  }
  const setup = () => {
    const now = Date.now();
    const mk = (id: string, ago: number) => makeSession({ id, projectId: 'p1', title: id, lastEventAt: now - ago, lastActivityAt: now - ago });
    const hi = [makeMessage({ role: 'user', parts: [textPart('hi')] })];
    const client = createFakeHost({ 'session.recap': (p: { id: string }) => facts({ sessionId: p.id, pr: null, ticket: p.id === 's1' ? 'ONE-1' : 'TWO-2' }) });
    return renderWithIdx(<Switcher />, { client, state: { sessions: { s1: mk('s1', 2 * HOUR), s2: mk('s2', 3 * HOUR), s3: mk('s3', 1000) }, messages: { s1: hi, s2: hi, s3: hi }, profiles: [makeProfile()] } });
  };
  it('switching chats never leaves the first chat\'s card in front: the new chat shows its own', async () => {
    const { user } = setup();
    expect(await screen.findByText('ONE-1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'switch' }));
    expect(screen.queryByText('ONE-1')).toBeNull();
    expect(await screen.findByText('TWO-2')).toBeInTheDocument();
    expect(document.querySelector('[data-recap-card]')).toHaveAttribute('data-recap-card', 's2');
  });
  it('a chat opened fresh (not idle) shows no card, whatever the previous chat showed', async () => {
    const { user } = setup();
    expect(await screen.findByText('ONE-1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'switch fresh' }));
    expect(screen.queryByText('ONE-1')).toBeNull();
    expect(document.querySelector('[data-recap-card]')).toBeNull();
  });
  it('Continue here on one chat does not hide the next chat\'s card', async () => {
    const { user } = setup();
    await screen.findByText('ONE-1');
    await user.click(screen.getByRole('button', { name: RECAP.copy.continue }));
    expect(document.querySelector('[data-recap-card]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'switch' }));
    expect(await screen.findByText('TWO-2')).toBeInTheDocument();
  });
});

describe('IDX-1183 UX-56: a failed chat has no second card', () => {
  it('the recap card does not show on a chat that stopped with an error (the error card is the one card)', async () => {
    const now = Date.now();
    const s = makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: 'boom', lastEventAt: now - 2 * HOUR, lastActivityAt: now - 2 * HOUR });
    const client = createFakeHost({ 'session.recap': () => facts() });
    renderWithIdx(<RecapCard sessionId="s1" />, { client, state: { sessions: { s1: s }, messages: { s1: [makeMessage({ role: 'user', parts: [textPart('hi')] })] }, profiles: [makeProfile()] } });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(document.querySelector('[data-recap-card]')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.recap')).toBe(false);
  });
});

describe('ticket 1758: the hand-off names its source chat', () => {
  it('carries the idx://chat link with the title and the idx_read_chat line', () => {
    const text = handoffMessage(facts(), { id: 'abc-1', title: 'Fix login' });
    expect(text).toContain('[Fix login](idx://chat/abc-1)');
    expect(text).toContain('idx_read_chat');
  });
});
