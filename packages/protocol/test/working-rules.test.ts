import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME, WORKING_RULES } from '../src/config.js';
import { channelFor, composePack, renderDefaultMarkdown, resolveRules } from '../src/working-rules.js';

const mdPath = fileURLToPath(new URL('../rules/working-rules.default.md', import.meta.url));
const byId = (id: string, input = {}) => resolveRules(input).find((r) => r.id === id)!;

describe('IDX-547 working rules: resolution layers', () => {
  it('built-in: parallel thinking, expected vs actual, answer every question and bounded waits are on; the three suggestions are off', () => {
    const on = resolveRules().filter((r) => r.on).map((r) => r.id);
    expect(on).toEqual(['parallel-thinking', 'expected-vs-actual', 'answer-every-question', 'bounded-waits']);
    expect(resolveRules()).toHaveLength(7);
    expect(resolveRules().every((r) => r.source === 'built-in' && !r.edited)).toBe(true);
  });
  it('user layer beats built-in, project layer beats user, per rule', () => {
    const user = { 'verify-before-done': { on: true }, 'parallel-thinking': { on: false, text: 'user text' } };
    const project = { 'parallel-thinking': { on: true } };
    expect(byId('verify-before-done', { user, project })).toMatchObject({ on: true, source: 'user' });
    // project says on, user's text still applies (a layer only overrides what it says)
    expect(byId('parallel-thinking', { user, project })).toMatchObject({ on: true, text: 'user text', source: 'project', edited: true });
    expect(byId('wall-clock-first', { user, project })).toMatchObject({ on: false, source: 'built-in' });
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
    const { text, ruleIds } = composePack({ user: { 'verify-before-done': { on: true } } });
    expect(ruleIds).toEqual(['parallel-thinking', 'verify-before-done', 'expected-vs-actual', 'answer-every-question', 'bounded-waits']);
    expect(text.startsWith(WORKING_RULES.packHeader)).toBe(true);
    expect(text).toContain(`## ${WORKING_RULES.rules[0]!.title}\n${WORKING_RULES.rules[0]!.text}`);
    expect(text).not.toContain('Human wall-clock first');
  });
  it('master switch off, or every rule off, sends nothing', () => {
    expect(composePack({ enabled: false })).toEqual({ text: '', ruleIds: [] });
    expect(composePack({ user: { 'parallel-thinking': { on: false }, 'expected-vs-actual': { on: false }, 'answer-every-question': { on: false }, 'bounded-waits': { on: false } } })).toEqual({ text: '', ruleIds: [] });
  });
  it("parallel thinking carries Rahul's clarified intent and stays about ten lines", () => {
    const t = WORKING_RULES.rules[0]!.text;
    for (const needle of ['independent part', 'longest wait first', 'Ten 10-minute jobs', '1-2 items', 'scale out', 'idle', 'shared state', 'what could not and why', 'faster option', 'alternatives']) expect(t).toContain(needle);
    expect(t.split('\n').length).toBeLessThanOrEqual(10);
  });
  it('rule ids are unique and each text is short', () => {
    const ids = WORKING_RULES.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of WORKING_RULES.rules) expect(r.text.length).toBeLessThan(900);
  });
  it('IDX-662: Expected vs actual asks for expectations up front and takes actuals from the figures IDX supplies; never "not measured"', () => {
    const r = WORKING_RULES.rules.find((x) => x.id === 'expected-vs-actual')!;
    expect(r.text).toMatch(/^Before a task, state the expected time/);
    expect(r.text).toContain(`${PRODUCT_NAME} measured`);
    expect(r.text).toContain('never written as "not measured"');
    expect(r.text).toMatch(/left out/);
    expect(r.text).not.toMatch(/write "not measured"|or "not measured"\./);
    expect(r.text.split('\n').length).toBeLessThanOrEqual(5);
    expect(r.defaultOn).toBe(true);
  });
  it('IDX-594: the rule stays editable with default + Reset (an edit wins; blank text returns the default)', () => {
    const edited = byId('expected-vs-actual', { user: { 'expected-vs-actual': { text: 'my words' } } });
    expect(edited.text).toBe('my words');
    expect(edited.edited).toBe(true);
    expect(edited.defaultText).toContain(`${PRODUCT_NAME} measured`);
    const reset = byId('expected-vs-actual', { user: { 'expected-vs-actual': { text: '  ' } } });
    expect(reset.text).toBe(reset.defaultText);
    expect(reset.edited).toBe(false);
  });
  it('the shipped markdown default file is the table, word for word', () => {
    if (process.env.UPDATE_RULES_MD) writeFileSync(mdPath, renderDefaultMarkdown());
    expect(readFileSync(mdPath, 'utf8')).toBe(renderDefaultMarkdown());
  });
});

describe('IDX-547 working rules: channels', () => {
  it('Claude uses the system prompt; the other CLIs the first turn; a terminal nothing', () => {
    expect(channelFor('claude')).toBe('system-prompt');
    for (const k of ['gemini', 'grok', 'cursor']) expect(channelFor(k)).toBe('first-turn');
    expect(channelFor('shell')).toBe('none');
  });
});
