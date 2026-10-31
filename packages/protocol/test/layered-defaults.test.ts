import { describe, expect, it } from 'vitest';
import { LAYERED_DEFAULTS, type LayeredItem } from '../src/config-layered-defaults.js';
import { WORKING_RULES, RECAP } from '../src/config.js';
import { diffLines, resolveAll, resolveItem, textFor, usableText } from '../src/layered-defaults.js';

const item: LayeredItem = { id: 'template:x', kind: 'templates', title: 'X', summary: 's', text: 'built-in' };

describe('IDX-509 layered defaults: resolution order', () => {
  it('no layer says anything: built-in', () => {
    expect(resolveItem(item)).toMatchObject({ text: 'built-in', source: 'built-in', edited: false, layers: ['built-in'] });
  });
  it('user beats built-in', () => {
    expect(resolveItem(item, { user: { 'template:x': 'mine' } })).toMatchObject({ text: 'mine', source: 'user', edited: true, layers: ['user', 'built-in'] });
  });
  it('remote sits between user and built-in', () => {
    expect(resolveItem(item, { remote: { 'template:x': 'signed' } })).toMatchObject({ text: 'signed', source: 'remote' });
    expect(resolveItem(item, { remote: { 'template:x': 'signed' }, user: { 'template:x': 'mine' } })).toMatchObject({ text: 'mine', source: 'user', layers: ['user', 'remote', 'built-in'] });
  });
  it('project beats user, remote and built-in', () => {
    const r = resolveItem(item, { project: { 'template:x': 'proj' }, user: { 'template:x': 'mine' }, remote: { 'template:x': 'signed' } });
    expect(r).toMatchObject({ text: 'proj', source: 'project', layers: ['project', 'user', 'remote', 'built-in'] });
  });
  it('a blank text is no opinion and falls to the next layer', () => {
    expect(resolveItem(item, { project: { 'template:x': '   ' }, user: { 'template:x': 'mine' } })).toMatchObject({ text: 'mine', source: 'user' });
  });
  it('text equal to the default is not "edited"', () => {
    expect(resolveItem(item, { user: { 'template:x': 'built-in' } })).toMatchObject({ source: 'user', edited: false });
  });
  it('long text is cut at the cap; the layer order is fixed', () => {
    expect(usableText('a'.repeat(LAYERED_DEFAULTS.textMaxChars + 50))!.length).toBe(LAYERED_DEFAULTS.textMaxChars);
    expect(LAYERED_DEFAULTS.layers).toEqual(['project', 'user', 'remote', 'built-in']);
  });
  it('textFor and resolveAll cover the registry; unknown id is undefined', () => {
    expect(resolveAll()).toHaveLength(LAYERED_DEFAULTS.items.length);
    expect(textFor('template:handoff.next', { user: { 'template:handoff.next': 'Go:' } })).toBe('Go:');
    expect(textFor('nope')).toBeUndefined();
  });
});

describe('IDX-509 registry', () => {
  it('ids are unique and every kind is declared', () => {
    const ids = LAYERED_DEFAULTS.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const kinds = new Set(LAYERED_DEFAULTS.kinds.map((k) => k.id));
    for (const i of LAYERED_DEFAULTS.items) expect(kinds.has(i.kind)).toBe(true);
  });
  it('items read the same constants the features read (no copy)', () => {
    for (const r of WORKING_RULES.rules) expect(textFor(`rule:${r.id}`)).toBe(r.text);
    expect(textFor('template:handoff.heading')).toBe(RECAP.copy.handoff.heading);
    expect(textFor('instruction:pack.header')).toBe(WORKING_RULES.packHeader);
  });
});

describe('IDX-509 diff vs default', () => {
  it('identical text is all same', () => {
    expect(diffLines('a\nb', 'a\nb').every((l) => l.op === 'same')).toBe(true);
  });
  it('shows added and removed lines in order', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc\nd')).toEqual([
      { op: 'same', text: 'a' }, { op: 'remove', text: 'b' }, { op: 'add', text: 'B' }, { op: 'same', text: 'c' }, { op: 'add', text: 'd' },
    ]);
  });
});
