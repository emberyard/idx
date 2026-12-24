import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME, WORKING_RULES } from '../src/config.js';
import { channelFor, composePack, renderDefaultMarkdown, resolveRules } from '../src/working-rules.js';

const mdPath = fileURLToPath(new URL('../rules/working-rules.default.md', import.meta.url));
const byId = (id: string, input = {}) => resolveRules(input).find((r) => r.id === id)!;

describe('IDX-547 working rules: resolution layers', () => {
  it('built-in: every rule is on (ticket 1383 turned on Save waiting time and Capture real behaviour)', () => {
    const on = resolveRules().filter((r) => r.on).map((r) => r.id);
    expect(on).toEqual(['parallel-thinking', 'wall-clock-first', 'capture-real-behaviour', 'verify-before-done', 'no-unverified-claims', 'expected-vs-actual', 'answer-every-question', 'short-answer-first', 'ask-with-question-tool', 'project-memory', 'bounded-waits']);
    expect(resolveRules()).toHaveLength(11);
    expect(resolveRules().every((r) => r.source === 'built-in' && !r.edited)).toBe(true);
  });
  it('user layer beats built-in, project layer beats user, per rule', () => {
    const user = { 'capture-real-behaviour': { on: false }, 'parallel-thinking': { on: false, text: 'user text' } };
    const project = { 'parallel-thinking': { on: true } };
    // A stored Off stays off although the built-in default is now On.
    expect(byId('capture-real-behaviour', { user, project })).toMatchObject({ on: false, source: 'user' });
    // project says on, user's text still applies (a layer only overrides what it says)
    expect(byId('parallel-thinking', { user, project })).toMatchObject({ on: true, text: 'user text', source: 'project', edited: true });
    expect(byId('wall-clock-first', { user, project })).toMatchObject({ on: true, source: 'built-in' });
  });
  it('a blank edited text means no edit; an over-long one is cut to the limit; unknown ids are ignored', () => {
    expect(byId('parallel-thinking', { user: { 'parallel-thinking': { text: '   ' } } })).toMatchObject({ edited: false, source: 'built-in' });
    const long = byId('parallel-thinking', { user: { 'parallel-thinking': { text: 'x'.repeat(WORKING_RULES.textMaxChars + 50) } } });
    expect(long.text).toHaveLength(WORKING_RULES.textMaxChars);
    expect(resolveRules({ user: { nope: { on: true } } }).map((r) => r.id)).not.toContain('nope');
  });
  it('reset = dropping the override: the rule is back to the built-in default', () => {
    const edited = { user: { 'parallel-thinking': { on: false, text: 'mine' } } };
    expect(byId('parallel-thinking', edited)).toMatchObject({ on: false, edited: true });
    expect(byId('parallel-thinking', { user: {} })).toMatchObject({ on: true, edited: false, text: WORKING_RULES.rules[0]!.text });
  });
});

describe('IDX-547 working rules: the pack', () => {
  it('contains the header and only enabled rules, in table order, with their exact text', () => {
    const { text, ruleIds } = composePack({ user: { 'wall-clock-first': { on: false } } });
    expect(ruleIds).toEqual(['parallel-thinking', 'capture-real-behaviour', 'verify-before-done', 'no-unverified-claims', 'expected-vs-actual', 'answer-every-question', 'short-answer-first', 'ask-with-question-tool', 'project-memory', 'bounded-waits']);
    expect(text.startsWith(WORKING_RULES.packHeader)).toBe(true);
    expect(text).toContain(`## ${WORKING_RULES.rules[0]!.title}\n${WORKING_RULES.rules[0]!.text}`);
    expect(text).not.toContain('Human wall-clock first');
  });
  it('master switch off, or every rule off, sends nothing', () => {
    expect(composePack({ enabled: false })).toEqual({ text: '', ruleIds: [] });
    const off = Object.fromEntries(WORKING_RULES.rules.map((r) => [r.id, { on: false }]));
    expect(composePack({ user: off })).toEqual({ text: '', ruleIds: [] });
  });
  it("parallel thinking carries Rahul's clarified intent and stays about ten lines", () => {
    const t = WORKING_RULES.rules[0]!.text;
    for (const needle of ['independent part', 'longest wait first', '1-2 items', 'This computer is shared', 'only when the person asks', 'shared state', 'what could not and why', 'faster option', 'alternatives']) expect(t).toContain(needle);
    expect(t.split('\n').length).toBeLessThanOrEqual(10);
  });
  it('rule ids are unique and each text is short', () => {
    const ids = WORKING_RULES.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of WORKING_RULES.rules) expect(r.text.length).toBeLessThan(900);
  });
  it('IDX-693: Expected vs actual asks for an expectation only on tasks over ~2 minutes; IDX owns the actuals; never a line about the previous turn', () => {
    const r = WORKING_RULES.rules.find((x) => x.id === 'expected-vs-actual')!;
    expect(r.text).toMatch(/^Only for a task likely to take more than about 2 minutes/);
    expect(r.text).toContain('A quick answer gets no expectation.');
    expect(r.text).toContain(`${PRODUCT_NAME} measures the actual time, steps and cost and shows them to the user itself. Do not report them.`);
    expect(r.text).toContain('Never mention measured figures unless the user asks, or a real task ran more than 25% over your expectation');
    expect(r.text).toContain('Never write a line about the previous turn');
    // The IDX-662 wording that made agents narrate meta numbers is gone.
    for (const gone of ['use the figures', 'Final summaries carry', 'not measured', 'hands you with the next message']) expect(r.text).not.toContain(gone);
    expect(r.text.split('\n').length).toBeLessThanOrEqual(5);
    expect(r.defaultOn).toBe(true);
  });
  it('IDX-693: No unverified claims is on by default and names what may never be claimed unseen; Verify before done is on too', () => {
    const r = WORKING_RULES.rules.find((x) => x.id === 'no-unverified-claims')!;
    expect(r.defaultOn).toBe(true);
    for (const needle of ['number', 'file', 'tool result', 'test result', 'price', 'version', '"done"', 'this turn\'s output', '"not checked"', 'Never invent an earlier estimate', 'not money spent']) expect(r.text).toContain(needle);
    expect(WORKING_RULES.rules.find((x) => x.id === 'verify-before-done')!.defaultOn).toBe(true);
  });
  it('IDX-1643: no interrupting questions; one question only before an irreversible step, through the question tool', () => {
    const r = WORKING_RULES.rules.find((x) => x.id === 'ask-with-question-tool')!;
    expect(r.defaultOn).toBe(true);
    for (const needle of ['Do not interrupt the user with questions', 'did not ask for', 'take the sensible default', 'Never ask again after they answered or declined', 'AskUserQuestion', 'Needs you']) expect(r.text).toContain(needle);
    expect(r.text).not.toContain('recommend');
    // It reaches every chat by default, Claude and the first-turn CLIs alike.
    expect(composePack().ruleIds).toContain('ask-with-question-tool');
    expect(composePack().text).toContain('AskUserQuestion');
    const shape = WORKING_RULES.rules.find((x) => x.id === 'short-answer-first')!.text;
    expect(shape).toContain('Do not end a reply with questions');
    expect(shape).not.toContain('Ask at most 3 questions');
    expect(shape).toContain('start with which task it is about');
    // The reference points at the rule by its current title.
    expect(shape).toContain(`"${r.title}"`);
  });
  it('IDX-1643: a person\'s own edited text for the question rule still wins', () => {
    const edited = byId('ask-with-question-tool', { user: { 'ask-with-question-tool': { text: 'my words' } } });
    expect(edited.text).toBe('my words');
    expect(edited.edited).toBe(true);
  });
  it('IDX-594: the rule stays editable with default + Reset (an edit wins; blank text returns the default)', () => {
    const edited = byId('expected-vs-actual', { user: { 'expected-vs-actual': { text: 'my words' } } });
    expect(edited.text).toBe('my words');
    expect(edited.edited).toBe(true);
    expect(edited.defaultText).toContain(`${PRODUCT_NAME} measures the actual`);
    const reset = byId('expected-vs-actual', { user: { 'expected-vs-actual': { text: '  ' } } });
    expect(reset.text).toBe(reset.defaultText);
    expect(reset.edited).toBe(false);
  });
  it('the shipped markdown default file is the table, word for word', () => {
    if (process.env.UPDATE_RULES_MD) writeFileSync(mdPath, renderDefaultMarkdown());
    expect(readFileSync(mdPath, 'utf8')).toBe(renderDefaultMarkdown());
  });
});

describe('IDX-718: the two default rules are in the pack once, editable with Reset', () => {
  it('Answer every question and Expected vs actual are on by default, once each, with their honest wording', () => {
    const rules = resolveRules();
    for (const id of ['answer-every-question', 'expected-vs-actual']) {
      expect(rules.filter((r) => r.id === id)).toHaveLength(1);
      expect(byId(id)).toMatchObject({ on: true, edited: false, source: 'built-in' });
    }
    expect(new Set(rules.map((r) => r.title)).size).toBe(rules.length); // no duplicate rule under another name
    const answer = byId('answer-every-question').text;
    expect(answer).toContain('Answer each one explicitly, first, before status or next steps.');
    const eva = byId('expected-vs-actual').text;
    expect(eva).toContain('Only for a task likely to take more than about 2 minutes');
    expect(eva).toContain('Never mention measured figures unless the user asks');
    expect(eva).not.toMatch(/not measured|use the figures/);
    // editable, and Reset (dropping the override) brings the default back
    for (const id of ['answer-every-question', 'expected-vs-actual']) {
      expect(byId(id, { user: { [id]: { text: 'mine', on: false } } })).toMatchObject({ text: 'mine', on: false, edited: true });
      expect(byId(id, { user: {} })).toMatchObject({ edited: false, on: true });
    }
    const pack = composePack().text;
    expect(pack).toContain('## Answer every question asked');
    expect(pack).toContain('## Expected vs actual');
  });
});

describe('IDX-547 working rules: channels', () => {
  it('Claude uses the system prompt; the other CLIs the first turn; a terminal nothing', () => {
    expect(channelFor('claude')).toBe('system-prompt');
    for (const k of ['gemini', 'grok', 'cursor']) expect(channelFor(k)).toBe('first-turn');
    expect(channelFor('shell')).toBe('none');
  });
});
