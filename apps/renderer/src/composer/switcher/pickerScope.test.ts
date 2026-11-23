import { describe, expect, it } from 'vitest';
import { makeProfile } from '../../test/fixtures';
import { sanitizePrefs } from '../../theme/prefs';
import { accountKey, applyScope, LOCAL_KEY, onlyThese, parseTypedScope, QUOTA_KEY, scopeWords, toggleKey } from './pickerScope';
import type { PickRow, SwitchAccount } from './switcherModel';

/** Ticket 1370 (owner): include / exclude providers in the model search. Invented names. */
const acct = (id: string, agent: SwitchAccount['agent'], cliName: string, extra: Partial<SwitchAccount> = {}): SwitchAccount =>
  ({ id, label: id, agent, cliName, provider: 'claude', cli: null, profile: makeProfile({ id }), limit: { tone: 'ok', text: '' }, metered: false, ...extra } as SwitchAccount);
const ACCOUNTS = [
  acct('personal', 'claude', 'Claude'),
  acct('ollama', 'claude', 'Claude', { profile: makeProfile({ id: 'ollama', kind: 'claude-custom' as never, config: { endpointMode: 'local' } as never }) }),
  acct('cx', 'codex', 'Codex', { limit: { tone: 'limited', text: 'Limit reached' } as never }),
  acct('gm', 'gemini', 'Gemini'),
];
const row = (accountId: string, value: string, extra: Partial<PickRow> = {}): PickRow => {
  const a = ACCOUNTS.find((x) => x.id === accountId)!;
  return { key: `${accountId}:${value}`, accountId, agent: a.agent, cliName: a.cliName, accountLabel: a.label, value, label: value, tags: [], auto: false, custom: false, billed: false, ...extra };
};
const ROWS = [row('personal', 'opus'), row('ollama', 'lumen-chat:70b'), row('cx', 'gpt-5.5-codex'), row('gm', 'gemini-3-pro'), row('gm', 'gemini-3-flash')];
const of = (id: string) => ACCOUNTS.find((a) => a.id === id);
const words = scopeWords(ACCOUNTS);

describe('typed provider filters', () => {
  it('-x and !x hide, @x and x: show only; words that name no provider stay search text (model tags keep their colon)', () => {
    expect(parseTypedScope('-gemini opus', words)).toEqual({ text: 'opus', include: [], exclude: ['gemini'] });
    expect(parseTypedScope('!gem 5', words)).toEqual({ text: '5', include: [], exclude: ['gemini'] });
    expect(parseTypedScope('@codex 5', words)).toEqual({ text: '5', include: ['codex'], exclude: [] });
    expect(parseTypedScope('claude: opus', words)).toEqual({ text: 'opus', include: ['claude'], exclude: [] });
    expect(parseTypedScope('qwen3:32b -instruct', words)).toEqual({ text: 'qwen3:32b -instruct', include: [], exclude: [] });
    expect(parseTypedScope('@local lumen', words).include).toEqual([LOCAL_KEY]);
  });
});

describe('include and exclude', () => {
  it('chips are either/or; quick filters must all hold; hidden always wins; the left-out count is reported', () => {
    expect(applyScope(ROWS, { include: [], hidden: [] }, of).shown).toHaveLength(5);
    const codexOrGemini = applyScope(ROWS, { include: ['codex', 'gemini'], hidden: [] }, of);
    expect(codexOrGemini.shown.map((r) => r.accountId)).toEqual(['cx', 'gm', 'gm']);
    expect(codexOrGemini.left).toBe(2);
    expect(applyScope(ROWS, { include: [], hidden: ['gemini'] }, of)).toMatchObject({ left: 2 });
    expect(applyScope(ROWS, { include: ['gemini'], hidden: ['gemini'] }, of).shown).toEqual([]);
    expect(applyScope(ROWS, { include: [], hidden: [accountKey('ollama')] }, of).shown.map((r) => r.value)).not.toContain('lumen-chat:70b');
    expect(applyScope(ROWS, { include: [LOCAL_KEY], hidden: [] }, of).shown.map((r) => r.value)).toEqual(['lumen-chat:70b']);
    expect(applyScope(ROWS, { include: [QUOTA_KEY], hidden: [] }, of).shown.map((r) => r.accountId)).not.toContain('cx');
    expect(applyScope(ROWS, { include: ['claude', LOCAL_KEY], hidden: [] }, of).shown.map((r) => r.value)).toEqual(['lumen-chat:70b']);
    expect(toggleKey(toggleKey([], 'codex'), 'codex')).toEqual([]);
  });

  it('"Only these models" keeps Auto and the model in use; blank keeps everything', () => {
    const rows = [row('gm', 'auto', { auto: true }), ...ROWS.filter((r) => r.accountId === 'gm'), row('gm', 'gemini-2-old')];
    expect(onlyThese(rows, [], () => false)).toHaveLength(4);
    expect(onlyThese(rows, ['gemini-3-pro'], (r) => r.value === 'gemini-2-old').map((r) => r.value)).toEqual(['auto', 'gemini-3-pro', 'gemini-2-old']);
  });

  it('is remembered: the prefs keep the lists across restarts and drop junk', () => {
    const p = sanitizePrefs({ pickerInclude: ['codex', 'codex', 3, ''], pickerHidden: ['gemini', 'acct:ollama'], pickerOnlyModels: { gm: ['gemini-3-pro', 7], empty: [] } } as never);
    expect(p.pickerInclude).toEqual(['codex']);
    expect(p.pickerHidden).toEqual(['gemini', 'acct:ollama']);
    expect(p.pickerOnlyModels).toEqual({ gm: ['gemini-3-pro'] });
    expect(sanitizePrefs({}).pickerHidden).toEqual([]);
  });
});
