import { CHAT_IDENTITY } from '#config';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { aboutLine, aboutPlacement, asksOf, cleanAsk, cutLine, isAck, rowLineParts, withoutInnerCutMark } from './aboutLine';

const user = (text: string, o: Partial<Parameters<typeof makeMessage>[0]> = {}) => makeMessage({ role: 'user', parts: [textPart(text)], ...o });
const MAX = CHAT_IDENTITY.aboutChars;
const s = makeSession({});

describe('about line (IDX-599)', () => {
  it('an empty chat has no line', () => {
    expect(aboutLine(s, [], MAX)).toBe('');
    expect(aboutLine(s, undefined, MAX)).toBe('');
  });
  it('an unloaded chat falls back to the first prompt the host keeps', () => {
    expect(aboutLine(makeSession({ preview: 'fix the sidebar overflow' }), undefined, MAX)).toBe('fix the sidebar overflow');
  });
  it('one ask is the line; first and latest are joined when the chat moved on', () => {
    expect(aboutLine(s, [user('fix the tab strip')], MAX)).toBe('fix the tab strip');
    expect(aboutLine(s, [user('fix the tab strip'), user('now add drag to reorder')], MAX)).toBe(`fix the tab strip${CHAT_IDENTITY.joiner}now add drag to reorder`);
  });
  it('a repeat of the first ask is not shown twice', () => {
    expect(aboutLine(s, [user('Fix the tab strip'), user('fix the tab strip')], MAX)).toBe('Fix the tab strip');
  });
  it('replies are not topics, and queued messages are ignored', () => {
    expect(aboutLine(s, [user('hi'), user('ok thanks'), user('real work', { queued: true })], MAX)).toBe('');
    expect(aboutLine(s, [user('rename the export'), user('go ahead')], MAX)).toBe('rename the export');
    expect(isAck('yes')).toBe(true);
    expect(isAck('yes please rename it now')).toBe(false);
  });
  it('a long ask is cut at the first sentence when it fits, else at a word with an ellipsis', () => {
    expect(cutLine('Fix the overflow. Then look at the tabs and the menus and everything else on the page today.', 60)).toBe('Fix the overflow');
    const long = 'refactor the whole renderer store so that every selector is memoised and typed end to end';
    const out = cutLine(long, 40);
    expect(Array.from(out).length).toBeLessThanOrEqual(40);
    expect(out.endsWith(CHAT_IDENTITY.ellipsis)).toBe(true);
    expect(out).not.toMatch(/\s…$/);
    expect(cutLine('see config.ts for the full list of settings used by the sidebar rows here', 30)).toMatch(/…$/);
  });
  it('code blocks are dropped: a code-only message has no topic, text around code stays', () => {
    expect(cleanAsk('```ts\nconst a = 1;\n```')).toBe('');
    expect(cleanAsk('why does this fail?\n```\nboom()\n```\nit worked yesterday')).toBe('why does this fail? it worked yesterday');
    expect(cleanAsk('```ts\nunterminated code')).toBe('');
    expect(cleanAsk('use `pnpm test` here')).toBe('use pnpm test here');
    expect(aboutLine(s, [user('```\nonly code\n```'), user('explain the failing test')], MAX)).toBe('explain the failing test');
  });
  it('a slash command is dropped and its arguments become the topic; a bare command and a path are handled', () => {
    expect(cleanAsk('/review the sidebar change')).toBe('the sidebar change');
    expect(cleanAsk('/compact')).toBe('');
    expect(cleanAsk('/Users/me/project/file.ts is broken')).toBe('/Users/me/project/file.ts is broken');
    expect(aboutLine(s, [user('/init'), user('/review the tab strip')], MAX)).toBe('the tab strip');
  });
  it('non-English text is cut by characters, never in the middle of a character', () => {
    const jp = 'サイドバーの幅が狭いときに行がはみ出す問題を直してください。そのあとでタブも確認してください';
    expect(cutLine(jp, 30)).toBe('サイドバーの幅が狭いときに行がはみ出す問題を直してください');
    const emoji = '🚀'.repeat(50);
    const cut = cutLine(emoji, 10);
    expect(Array.from(cut).length).toBeLessThanOrEqual(10);
    expect(cut).not.toMatch(/[\ud800-\udbff]$/);
    expect(aboutLine(s, [user('исправь переполнение боковой панели')], MAX)).toBe('исправь переполнение боковой панели');
    expect(isAck('да')).toBe(false);
  });
  it('the line never exceeds the length in settings, joined or not', () => {
    const msgs = [user('first ask with quite a few words in it to force a cut here'), user('the latest ask with also quite a few words in it to cut')];
    for (const max of [24, 40, 72, 200]) expect(Array.from(aboutLine(s, msgs, max)).length).toBeLessThanOrEqual(max);
  });
  it('asksOf keeps order and skips empties', () => {
    expect(asksOf(s, [user(''), user('one'), makeMessage({ role: 'assistant', parts: [textPart('answer')] }), user('two')])).toEqual(['one', 'two']);
  });
  it('rename, a CLI title and pin keep line 1; an auto title gives it to the line', () => {
    expect(aboutPlacement({ titleSource: 'user', pinned: false })).toBe('beneath');
    expect(aboutPlacement({ titleSource: 'cli', pinned: false })).toBe('beneath');
    expect(aboutPlacement({ titleSource: 'auto-local', pinned: true })).toBe('beneath');
    expect(aboutPlacement({ titleSource: 'auto-local', pinned: false })).toBe('title');
    expect(aboutPlacement({ pinned: false })).toBe('title');
  });
});

describe('ticket 885: the row line puts the purpose before the facts', () => {
  it('keeps both, trimmed, purpose first', () => {
    expect(rowLineParts(' Fix the login bug ', ' 1 file · +290 −0 ')).toEqual({ purpose: 'Fix the login bug', facts: '1 file · +290 −0' });
  });
  it('facts alone stay facts, they never become the purpose', () => {
    expect(rowLineParts('', '1 file · +290 −0')).toEqual({ purpose: '', facts: '1 file · +290 −0' });
  });
});

describe('IDX-1183 (R2-44): emphasis marks go in pairs only', () => {
  it('keeps the underscore in a name, drops the marks of real emphasis', () => {
    expect(cleanAsk('Add an is_sorted helper to the list')).toBe('Add an is_sorted helper to the list');
    expect(cleanAsk('fix _this_ and **that** and ~~old~~')).toBe('fix this and that and old');
    expect(cleanAsk('call my_func_name twice')).toBe('call my_func_name twice');
  });
});

describe('a first → latest title in a row', () => {
  it('drops the first part\'s own cut mark, so a clipped row never reads "…  …"', () => {
    expect(withoutInnerCutMark('Earlier note 1: the quiet… → Rewrite the quiet column…')).toBe('Earlier note 1: the quiet → Rewrite the quiet column…');
    expect(withoutInnerCutMark('Earlier note 1: the quiet... → Rewrite')).toBe('Earlier note 1: the quiet → Rewrite');
    expect(withoutInnerCutMark('One ask…')).toBe('One ask…');
  });
});
