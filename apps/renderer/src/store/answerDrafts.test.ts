import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STOPPED_ASK } from '#config';
import { clearAnswerDraft, clearQuestionDrafts, loadAnswerDraft, pruneAnswerDrafts, questionDraftId, saveAnswerDraft, type Picked } from './answerDrafts';

/** IDX-1196: a question card's unsent choices survive a relaunch, and a bad or expired copy is dropped. */

const pick = (labels: string[] = [], other = false, otherText = ''): Picked => ({ labels, other, otherText });
const key = (id: string) => STOPPED_ASK.draftKeyPrefix + id;

beforeEach(() => { localStorage.clear(); });

describe('answer drafts', () => {
  it('saves and loads a choice, including a very long typed answer', () => {
    const huge = 'あ'.repeat(200_000);
    const picks = [pick(['Keep it']), pick([], true, huge)];
    saveAnswerDraft('perm-1', picks, 1_000);
    expect(loadAnswerDraft('perm-1', 2, 1_000)).toEqual(picks);
    expect(loadAnswerDraft('perm-1', 2, 1_000 + STOPPED_ASK.draftTtlMs)).toEqual(picks);
    expect(loadAnswerDraft('perm-1', 2, 1_000 + STOPPED_ASK.draftTtlMs + 1)).toBeNull();
  });

  it('an empty choice removes the stored draft', () => {
    saveAnswerDraft('perm-1', [pick(['A'])], 1_000);
    saveAnswerDraft('perm-1', [pick()], 1_100);
    expect(localStorage.getItem(key('perm-1'))).toBeNull();
    expect(loadAnswerDraft('perm-1', 1, 1_100)).toBeNull();
  });

  it('rejects a count mismatch, a bad shape, and corrupt JSON', () => {
    saveAnswerDraft('perm-1', [pick(['A']), pick(['B'])], 50);
    expect(loadAnswerDraft('perm-1', 1, 50)).toBeNull();
    localStorage.setItem(key('perm-2'), JSON.stringify({ at: 50, picks: [{ labels: 'nope', other: false, otherText: '' }] }));
    expect(loadAnswerDraft('perm-2', 1, 50)).toBeNull();
    localStorage.setItem(key('perm-3'), '{');
    expect(loadAnswerDraft('perm-3', 1, 50)).toBeNull();
  });

  it('prune drops expired and corrupt drafts and leaves everything else', () => {
    const now = 5_000_000;
    localStorage.setItem(key('fresh'), JSON.stringify({ at: now, picks: [pick(['A'])] }));
    localStorage.setItem(key('old'), JSON.stringify({ at: now - STOPPED_ASK.draftTtlMs - 1, picks: [pick(['B'])] }));
    localStorage.setItem(key('bad'), '{not json');
    localStorage.setItem('idx.other', 'keep');
    pruneAnswerDrafts(now);
    expect(localStorage.getItem(key('fresh'))).toContain('A');
    expect(localStorage.getItem(key('old'))).toBeNull();
    expect(localStorage.getItem(key('bad'))).toBeNull();
    expect(localStorage.getItem('idx.other')).toBe('keep');
  });

  it('clearing a chat drops only that chat\'s question drafts', () => {
    const a = questionDraftId('s1', ['Ship it?']);
    const b = questionDraftId('s1', ['Ship it?', 'Who?']);
    const other = questionDraftId('s10', ['Ship it?']);
    saveAnswerDraft(a, [pick(['Yes'])], 10);
    saveAnswerDraft(b, [pick(['Yes']), pick(['Me'])], 10);
    saveAnswerDraft(other, [pick(['No'])], 10);
    saveAnswerDraft('perm-s1', [pick(['Allow'])], 10);
    expect(questionDraftId('s1', ['Ship it?'])).toBe(a);
    expect(questionDraftId('s1', ['Ship it? '])).not.toBe(a);
    clearQuestionDrafts('s1');
    expect(localStorage.getItem(key(a))).toBeNull();
    expect(localStorage.getItem(key(b))).toBeNull();
    expect(loadAnswerDraft(other, 1, 10)).toEqual([pick(['No'])]);
    expect(loadAnswerDraft('perm-s1', 1, 10)).toEqual([pick(['Allow'])]);
    clearAnswerDraft('perm-s1');
    expect(loadAnswerDraft('perm-s1', 1, 10)).toBeNull();
  });

  it('a blocked or full store does not throw', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(() => saveAnswerDraft('perm-1', [pick(['A'])], 10)).not.toThrow();
    setItem.mockRestore();
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadAnswerDraft('perm-1', 1, 10)).toBeNull();
    expect(() => pruneAnswerDrafts(10)).not.toThrow();
    expect(() => clearQuestionDrafts('s1')).not.toThrow();
    expect(() => clearAnswerDraft('perm-1')).not.toThrow();
    getItem.mockRestore();
  });
});
