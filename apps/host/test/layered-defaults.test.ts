import { describe, expect, it } from 'vitest';
import { LAYERED_DEFAULTS } from '@idx/protocol/config-layered-defaults';
import { WORKING_RULES } from '@idx/protocol/config';
import type { HostSettings } from '@idx/protocol/schemas';
import { composePack } from '@idx/protocol/working-rules';
import { LayeredDefaultsService } from '../src/rules/layered-defaults-service.js';

const HEAD = 'template:handoff.heading';
function make(on = true, remote?: Record<string, string>) {
  let s: HostSettings = { sandboxCleanupDays: 0 };
  const settings = { get: () => s, set: (p: Partial<HostSettings>) => { s = { ...s, ...p }; return s; } };
  const svc = new LayeredDefaultsService({ settings, labs: { allows: () => on }, ...(remote ? { remote: { texts: () => remote } } : {}) });
  return { svc, get: () => s };
}
const view = (st: ReturnType<LayeredDefaultsService['state']>, id: string) => st.items.find((i) => i.id === id)!;

describe('IDX-509 layered defaults service', () => {
  it('starts all built-in', () => {
    const { svc } = make();
    expect(svc.state().items.every((i) => i.source === 'built-in' && !i.edited)).toBe(true);
  });
  it('user then project override, each with its source; reset goes back down one layer', () => {
    const { svc, get } = make();
    svc.set(undefined, HEAD, 'mine');
    expect(view(svc.state(), HEAD)).toMatchObject({ text: 'mine', source: 'user', ownText: 'mine' });
    svc.set('p1', HEAD, 'proj');
    expect(view(svc.state('p1'), HEAD)).toMatchObject({ text: 'proj', source: 'project', inheritedText: 'mine' });
    expect(view(svc.state('p2'), HEAD)).toMatchObject({ text: 'mine', source: 'user' });
    svc.set('p1', HEAD, null);
    expect(view(svc.state('p1'), HEAD)).toMatchObject({ text: 'mine', source: 'user' });
    expect(get().layeredDefaultsByProject).toEqual({});
    svc.set(undefined, HEAD, null);
    expect(view(svc.state(), HEAD).source).toBe('built-in');
    expect(get().layeredDefaults).toEqual({});
  });
  it('saving the built-in text is a reset, not an edit', () => {
    const { svc, get } = make();
    svc.set(undefined, HEAD, view(svc.state(), HEAD).defaultText);
    expect(get().layeredDefaults ?? {}).toEqual({});
  });
  it('remote layer slots between user and built-in', () => {
    const { svc } = make(true, { [HEAD]: 'signed' });
    expect(view(svc.state(), HEAD)).toMatchObject({ text: 'signed', source: 'remote' });
    svc.set(undefined, HEAD, 'mine');
    expect(view(svc.state(), HEAD).source).toBe('user');
  });
  it('rule texts share storage with the Working rules page and keep the on/off choice', () => {
    const { svc, get } = make();
    const id = `rule:${WORKING_RULES.rules[0]!.id}`;
    const rid = WORKING_RULES.rules[0]!.id;
    svc.set(undefined, id, 'custom rule');
    expect(get().workingRules?.[rid]).toEqual({ text: 'custom rule' });
    expect(composePack({ user: get().workingRules }).text).toContain('custom rule');
    svc.set('p1', id, 'proj rule');
    expect(get().workingRulesByProject?.p1?.[rid]).toEqual({ text: 'proj rule' });
    expect(view(svc.state('p1'), id).source).toBe('project');
    svc.set('p1', id, null);
    svc.set(undefined, id, null);
    expect(get().workingRules).toEqual({});
    expect(get().workingRulesByProject).toEqual({});
  });
  it('switch off: consumers read built-in text, templates cannot be changed, rules still can', () => {
    const on = make(true);
    on.svc.set(undefined, HEAD, 'mine');
    on.svc.set(undefined, 'instruction:pack.header', 'My header');
    expect(on.svc.texts()[HEAD]).toBe('mine');
    expect(on.svc.headerFor()).toBe('My header');
    const off = make(false);
    expect(() => off.svc.set(undefined, HEAD, 'x')).toThrow(/Layered defaults/);
    expect(() => off.svc.set(undefined, `rule:${WORKING_RULES.rules[0]!.id}`, 'x')).not.toThrow();
    expect(off.svc.state().on).toBe(false);
    // stored override stays but is not applied while off
    const { svc, get } = make(true);
    svc.set(undefined, HEAD, 'mine');
    const offSvc = new LayeredDefaultsService({ settings: { get, set: () => get() }, labs: { allows: () => false } });
    expect(offSvc.texts()[HEAD]).toBe(LAYERED_DEFAULTS.items.find((i) => i.id === HEAD)!.text);
    expect(offSvc.headerFor()).toBeUndefined();
  });
  it('unknown id is refused; the header reaches the pack', () => {
    const { svc } = make();
    expect(() => svc.set(undefined, 'template:nope', 'x')).toThrow(/Unknown/);
    svc.set(undefined, 'instruction:pack.header', 'My header');
    expect(composePack({ header: svc.headerFor() }).text.startsWith('My header\n\n')).toBe(true);
    expect(composePack().text.startsWith(WORKING_RULES.packHeader)).toBe(true);
  });
});
