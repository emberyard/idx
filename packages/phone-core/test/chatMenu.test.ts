import { describe, expect, it } from 'vitest';
import { ALL_CHATS, CHAT_ACTIONS } from '@idx/protocol/config';
import { chatMenuItems, detailsOf, lastAnswerText, type ChatMenuFacts } from '../src/chatMenu.ts';

const facts = (o: Partial<ChatMenuFacts> = {}): ChatMenuFacts => ({ pinned: false, archived: false, working: false, hasAnswer: true, macSupports: true, macOldReason: 'old', noAnswerReason: 'none', ...o });

describe('IDX-1592 chat menu', () => {
  it('uses the Mac\'s own names, in the mock\'s order', () => {
    expect(chatMenuItems(facts()).map((i) => i.label)).toEqual([CHAT_ACTIONS.pin.label, CHAT_ACTIONS.rename.label, CHAT_ACTIONS.copyAnswer.label, CHAT_ACTIONS.archive.label]);
    expect(chatMenuItems(facts()).map((i) => i.label)).toEqual(['Pin chat', 'Rename chat', 'Copy last answer', 'Archive']);
  });
  it('Unpin when pinned, Restore when archived, Stop only while it works', () => {
    expect(chatMenuItems(facts({ pinned: true }))[0]!.label).toBe(CHAT_ACTIONS.unpin.label);
    expect(chatMenuItems(facts({ archived: true })).at(-1)!.label).toBe(ALL_CHATS.copy.restore);
    const working = chatMenuItems(facts({ working: true }));
    expect(working.at(-1)).toMatchObject({ id: 'stop', label: 'Stop', danger: true });
    expect(chatMenuItems(facts({ working: true, archived: true })).some((i) => i.id === 'stop')).toBe(false);
  });
  it('an older Mac dims Pin, Rename and Restore with the reason, never Archive or Copy', () => {
    const items = chatMenuItems(facts({ macSupports: false }));
    expect(items.filter((i) => i.disabled).map((i) => i.id)).toEqual(['pin', 'rename']);
    expect(chatMenuItems(facts({ macSupports: false, archived: true })).find((i) => i.id === 'archive')!.disabled).toBe('old');
  });
  it('Copy last answer is dimmed with a reason when there is no answer', () => {
    expect(chatMenuItems(facts({ hasAnswer: false })).find((i) => i.id === 'copyAnswer')!.disabled).toBe('none');
  });
  it('lastAnswerText takes the newest assistant text only', () => {
    const m = (role: 'user' | 'assistant', text: string) => ({ role, parts: [{ type: 'text' as const, text }] });
    expect(lastAnswerText([m('assistant', 'old'), m('user', 'q'), m('assistant', 'new')])).toBe('new');
    expect(lastAnswerText([m('user', 'q')])).toBeNull();
  });
  it('detailsOf reads a missing or odd result as empty, and finds pictures among the changed files', () => {
    expect(detailsOf(null)).toMatchObject({ files: [], hiddenFiles: 0, canOpenChanges: false });
    const r = { summaryId: 's', files: { count: 4, add: 1, del: 0, diff: true, list: [{ path: 'a.ts', add: 1, del: 0 }, { path: 'out/hero.PNG', add: 0, del: 0 }] }, detail: { checks: [{ id: 'c', label: 'pnpm test', ok: true }] } } as never;
    const d = detailsOf(r);
    expect(d.hiddenFiles).toBe(2);
    expect(d.pictures).toEqual(['out/hero.PNG']);
    expect(d.checks).toHaveLength(1);
    expect(d.canOpenChanges).toBe(true);
  });
});
