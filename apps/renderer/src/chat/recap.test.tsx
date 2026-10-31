import { screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { REOPEN_COST, RECAP } from '#config';
import type { ChatRecap, LabsSnapshot } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { costHint, handoffMessage, recapView, replyExcerpt, shouldShowRecap } from './recap';
import { RecapCard } from './RecapCard';

/** ticket 705 O1: the recap card (quotes only), the hand-off text and the Labs cost hint. */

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
  it('quotes the first and last real asks (replies like ok left out), the reply first lines without code, counts', () => {
    const v = recapView(facts());
    expect(v.started).toBe('Build the IDX-702 labels');
    expect(v.lastAsked).toBe('now open the PR');
    expect(v.lastReply).toBe('Opened the PR. CI is green.');
    expect(v.files).toBe(RECAP.copy.files(2, 6, 2));
    expect(v.pr).toEqual({ url: PR_URL, label: `#${PR}`, merged: true });
    expect(recapView(facts({ lastAsks: ['Build the IDX-702 labels'] })).lastAsked).toBeNull();
    expect(Array.from(replyExcerpt('x'.repeat(RECAP.replyChars * 2))).length).toBeLessThanOrEqual(RECAP.replyChars);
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
    expect(handoffMessage(facts({ transcriptPath: null }), { id: 's1', title: 'L' })).toContain(RECAP.copy.handoff.noTranscript);
  });
});

describe('RecapCard', () => {
  const setup = (o: { idleMs: number; labs?: LabsSnapshot; f?: ChatRecap }) => {
    const now = Date.now();
    const s = makeSession({ id: 's1', projectId: 'p1', lastEventAt: now - o.idleMs, lastActivityAt: now - o.idleMs });
    if (o.labs) useLabsStore.setState({ snapshot: o.labs, load: 'ready' });
    const client = createFakeHost({ 'session.recap': () => o.f ?? facts() });
    return renderWithIdx(<RecapCard sessionId="s1" />, {
      client,
      state: { sessions: { s1: s }, messages: { s1: [makeMessage({ role: 'user', parts: [textPart('hi')] })] }, profiles: [makeProfile()] },
    });
  };
  const lab = (state: 'on' | 'off'): LabsSnapshot => ({ features: [{ id: REOPEN_COST.labId, name: 'Reopen cost hint', what: 'w', writes: 'w', since: '0.1.57', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null }] });
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

  it('shows the quotes after the idle threshold, with Continue first; Continue hides it', async () => {
    const { user, client } = setup({ idleMs: 2 * HOUR });
    expect(await screen.findByRole('region', { name: RECAP.copy.title })).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.recap')).toBe(true);
    expect(screen.getByText('now open the PR')).toBeInTheDocument();
    expect(screen.getByText(`#${PR} · ${RECAP.copy.merged}`)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual([RECAP.copy.continue, RECAP.copy.fresh, RECAP.copy.done]);
    expect(document.querySelector('[data-recap-cost]')).toBeNull(); // the Labs hint is Off by default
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

  it('Labs cost hint on, size not reported: Continue stays first and the line says not reported', async () => {
    setup({ idleMs: 2 * HOUR, labs: lab('on'), f: facts({ kind: 'gemini', contextTokens: null }) });
    await screen.findByRole('region', { name: RECAP.copy.title });
    await waitFor(() => expect(document.querySelector('[data-recap-cost="unknown"]')).not.toBeNull());
    expect(screen.getAllByRole('button')[0]).toHaveTextContent(RECAP.copy.continue);
  });

  it('Done with this parks the chat', async () => {
    const { user } = setup({ idleMs: 2 * HOUR });
    await user.click(await screen.findByRole('button', { name: RECAP.copy.done }));
    expect(usePrefs.getState().parked.s1).toBeGreaterThan(0);
  });
});
