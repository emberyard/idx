import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE, PROTOCOL_VERSION } from '../src/config.js';
import { COMPAT_CONTRACT, SKIPPED_VERSIONS, compareVersions, isReleasedVersion, type Deprecation } from '../src/config-compat.js';
import { methods } from '../src/schemas/methods.js';
import { events } from '../src/schemas/events.js';
import { sample, samples, snapshotDiff, snapshotOf, snapshotProblems, stringMatching, validate, validateLenient, type JsonSchema, type ProtocolSnapshot } from '../src/compat-snapshot.js';

const dir = join(fileURLToPath(new URL('..', import.meta.url)), COMPAT_CONTRACT.dir);
export const recorded = (): ProtocolSnapshot[] =>
  readdirSync(dir).filter((f) => /^\d+\.\d+\.\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ProtocolSnapshot).sort((a, b) => compareVersions(a.version, b.version));

const current = (): ProtocolSnapshot => snapshotOf({ version: '0.0.0-current', protocol: PROTOCOL_VERSION, phoneMethods: PHONE_REMOTE.methods, phoneEvents: PHONE_REMOTE.events, methods, events });
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const newest = (): ProtocolSnapshot => recorded().at(-1)!;

describe('IDX-746 P2 recorded snapshots', () => {
  it('has one well-formed file per release from the first recorded one, with no gap', () => {
    const list = recorded();
    expect(list[0]!.version).toBe(COMPAT_CONTRACT.firstRecorded);
    for (const s of list) {
      expect(s.format).toBe(COMPAT_CONTRACT.format);
      expect(Number.isInteger(s.protocol)).toBe(true);
      for (const m of s.phoneMethods) expect(s.methods[m], `${s.version} ${m}`).toBeDefined();
      for (const e of s.phoneEvents) expect(s.events[e], `${s.version} ${e}`).toBeDefined();
    }
    // IDX-1554: no gap, except the numbers that were never tagged (SKIPPED_VERSIONS): every other patch number has its file.
    const patches = list.map((s) => Number(s.version.split('.')[2]));
    const skipped = new Set(SKIPPED_VERSIONS.map((v) => Number(v.split('.')[2])));
    const want: number[] = [];
    for (let n = patches[0]!; n <= patches.at(-1)!; n++) if (!skipped.has(n)) want.push(n);
    expect(patches).toEqual(want);
    for (const v of SKIPPED_VERSIONS) expect(list.some((s) => s.version === v), `${v} is listed as skipped but has a file`).toBe(false);
    expect(list.length).toBeGreaterThanOrEqual(COMPAT_CONTRACT.window);
  });
  it('records no phone methods before the phone gateway (0.1.50) and the allow-list after it', () => {
    const list = recorded();
    expect(list.find((s) => s.version === '0.1.50')!.phoneMethods).toEqual([]);
    expect(list.find((s) => s.version === '0.1.51')!.phoneMethods).toContain('session.answerPermission');
  });
});

describe('IDX-746 P2 the CI check: this build against the newest release', () => {
  it('removes or renames nothing a phone uses, and asks for nothing new', () => {
    const released = recorded().filter((s) => isReleasedVersion(s.version));
    const problems = snapshotDiff(released.at(-1)!, current());
    expect(problems.map((p) => `${p.key}: ${p.message}`), COMPAT_CONTRACT.copy.fix).toEqual([]);
  });
  it('also holds against every release in the window (a removal made earlier would show here too)', () => {
    for (const old of recorded().slice(-COMPAT_CONTRACT.window)) {
      expect(snapshotDiff(old, current()).map((p) => `${old.version} ${p.key}: ${p.message}`)).toEqual([]);
    }
  });
});

describe('IDX-746 P2 schema diff catches a break', () => {
  const base = (): ProtocolSnapshot => clone(newest());
  const keys = (cur: ProtocolSnapshot, list?: readonly Deprecation[]): string[] => snapshotDiff(newest(), cur, list).map((p) => p.key);

  it('a removed or renamed method', () => {
    const cur = base();
    cur.phoneMethods = cur.phoneMethods.filter((m) => m !== 'session.list');
    delete cur.methods['session.list'];
    expect(keys(cur)).toEqual(['method:session.list']);
  });
  it('a removed or renamed event', () => {
    const cur = base();
    cur.phoneEvents = cur.phoneEvents.filter((m) => m !== 'snooze.changed');
    delete cur.events['snooze.changed'];
    expect(keys(cur)).toEqual(['event:snooze.changed']);
  });
  it('a field the Mac stopped sending (renamed), in a result and in an event, at any depth', () => {
    const cur = base();
    const item = (cur.methods['session.list']!.result.items as JsonSchema).properties as Record<string, unknown>;
    item.renamedTitle = item.title;
    delete item.title;
    const ev = ((cur.events['attention.changed']!.properties as Record<string, JsonSchema>).items!.items as JsonSchema).properties as Record<string, unknown>;
    const first = Object.keys(ev)[0]!;
    delete ev[first];
    const found = keys(cur);
    expect(found).toContain('session.list.result[].title');
    expect(found).toContain(`event:attention.changed.payload.items[].${first}`);
  });
  it('a field that was always sent and is now optional', () => {
    const cur = base();
    const item = cur.methods['session.list']!.result.items as JsonSchema;
    item.required = (item.required as string[]).filter((r) => r !== 'title');
    expect(keys(cur)).toContain('session.list.result[].title');
  });
  it('a changed type', () => {
    const cur = base();
    const props = (cur.methods['session.list']!.result.items as JsonSchema).properties as Record<string, JsonSchema>;
    props.title = { type: 'number' };
    expect(keys(cur)).toContain('session.list.result[].title');
  });
  it('a param that became required, a param enum that shrank, a params object that became strict', () => {
    const cur = base();
    const p = cur.methods['session.send']!.params;
    p.required = [...(p.required as string[]), 'brandNew'];
    (p.properties as Record<string, JsonSchema>).brandNew = { type: 'string' };
    const mode = (cur.methods['session.setMode']!.params.properties as Record<string, JsonSchema>).mode!;
    mode.enum = (mode.enum as string[]).slice(1);
    cur.methods['session.archive']!.params.additionalProperties = false;
    const found = keys(cur);
    expect(found).toContain('session.send.params.brandNew');
    expect(found).toContain('session.setMode.params.mode');
    expect(found).toContain('session.archive.params');
  });
  it('allows what is additive: a new method, event, optional param, optional result field and a wider result enum', () => {
    const cur = base();
    cur.phoneMethods.push('brand.new');
    cur.methods['brand.new'] = { params: { type: 'object', properties: {} }, result: { type: 'string' } };
    cur.phoneEvents.push('brand.event');
    cur.events['brand.event'] = { type: 'object', properties: {} };
    (cur.methods['session.send']!.params.properties as Record<string, JsonSchema>).extra = { type: 'string' };
    const item = cur.methods['session.list']!.result.items as JsonSchema;
    (item.properties as Record<string, JsonSchema>).extra = { type: 'string' };
    const status = (item.properties as Record<string, JsonSchema>).status!;
    if (Array.isArray(status.enum)) status.enum = [...status.enum, 'a-new-status'];
    expect(keys(cur)).toEqual([]);
  });
  it('lets a removal through only when a DEPRECATIONS row names it and its release has shipped', () => {
    const cur = base();
    cur.phoneMethods = cur.phoneMethods.filter((m) => m !== 'session.list');
    delete cur.methods['session.list'];
    const row = (removeAfter: string): Deprecation[] => [{ name: 'method:session.list', removeAfter, note: 'test' }];
    expect(keys(cur, row('9.9.9'))).toEqual(['method:session.list']);
    expect(keys(cur, row(newest().version))).toEqual([]);
    const field = base();
    ((field.methods['session.list']!.result.items as JsonSchema).properties as Record<string, unknown>).title = undefined;
    delete ((field.methods['session.list']!.result.items as JsonSchema).properties as Record<string, unknown>).title;
    expect(keys(field, [{ name: 'session.list.result[].title', removeAfter: newest().version, note: 'test' }])).toEqual([]);
  });
  it('reports nothing for identical snapshots', () => {
    expect(snapshotProblems(newest(), newest())).toEqual([]);
  });
});

describe('IDX-746 P2 samples and the validator', () => {
  it('every recorded result and event is satisfied by its own samples (the tools agree with zod)', () => {
    for (const s of recorded()) {
      for (const [name, m] of Object.entries(s.methods)) for (const v of samples(m.result)) expect(validate(m.result, v), `${s.version} ${name}`).toEqual([]);
      for (const [name, e] of Object.entries(s.events)) for (const v of samples(e)) expect(validate(e, v), `${s.version} ${name}`).toEqual([]);
    }
  });
  it('a string pattern is a value the host accepts (IDX-1133: an Expo push token, not "x")', () => {
    const schema: JsonSchema = { type: 'string', pattern: '^ExponentPushToken\\[[A-Za-z0-9_-]{10,180}\\]$' };
    expect(sample(schema)).toBe('ExponentPushToken[AAAAAAAAAA]');
    const negated = stringMatching('^[^0-9]$');
    expect(negated).toBeDefined();
    expect(/^[^0-9]$/.test(negated!)).toBe(true);
    expect(stringMatching('^[A-Za-z0-9_-]{10}')).toBe('AAAAAAAAAA');
    // IDX-1554: the language tag of voice.transcribe has an optional group; the sample must match the pattern, not fall back to 'x'.
    const tag = '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$';
    expect(new RegExp(tag).test(stringMatching(tag)!)).toBe(true);
    expect(stringMatching('^a(?:bc){2}(d)?$')).toBe('abcbc');
    expect(stringMatching('^(a|b)$')).toBeUndefined();
  });
  it('samples walk every value of an enum and every union branch', () => {
    const schema: JsonSchema = { type: 'object', required: ['a', 'b'], properties: { a: { enum: ['x', 'y', 'z'] }, b: { anyOf: [{ type: 'string' }, { type: 'number' }] } } };
    const got = samples(schema) as Array<{ a: string; b: unknown }>;
    expect(new Set(got.map((v) => v.a))).toEqual(new Set(['x', 'y', 'z']));
    expect(new Set(got.map((v) => typeof v.b))).toEqual(new Set(['string', 'number']));
  });
  it('validate rejects a value a strict reader would reject, ignores extra fields, and validateLenient drops a bad list item', () => {
    const schema: JsonSchema = { type: 'array', items: { type: 'object', required: ['s'], properties: { s: { enum: ['a', 'b'] } } } };
    expect(validate(schema, [{ s: 'a' }, { s: 'new', extra: 1 }])).not.toEqual([]);
    expect(validate(schema, [{ s: 'a', extra: 1 }])).toEqual([]);
    const lenient = validateLenient(schema, [{ s: 'a' }, { s: 'new' }]);
    expect(lenient).toEqual({ problems: [], dropped: 1 });
    expect(sample({ const: 7 })).toBe(7);
  });
});
