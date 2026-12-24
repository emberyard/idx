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
import { recapState } from './RecapCard';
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

// ticket 737 (Labs ▸ Simpler layout On): one card for where the chat stands: recap + the latest end-of-turn summary + the cost line (no switch).

describe('ticket 1758: the hand-off names its source chat', () => {
  it('carries the idx://chat link with the title and the idx_read_chat line', () => {
    const text = handoffMessage(facts(), { id: 'abc-1', title: 'Fix login' });
    expect(text).toContain('[Fix login](idx://chat/abc-1)');
    expect(text).toContain('idx_read_chat');
  });
});
