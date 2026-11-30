import { z } from 'zod';
import { ADDITIVE_OUTPUT_UNIONS, COMPAT_CONTRACT, DEPRECATIONS, compareVersions, type Deprecation } from './config-compat.js';

/**
 * IDX-746 P2 (plan `docs/design/phone-v2/compat-plan.md` §6, T6/T7/T8): the recorded shape of what a phone may call and receive.
 *
 * A snapshot is made from one release's schemas (`snapshotOf`, from the live modules or from a git tag via `scripts/compat/snapshot.mjs`),
 * stored as JSON in `packages/protocol/fixtures/host/<version>.json` and used three ways:
 *  - `diffSnapshots` fails CI when the current protocol removes or renames a method, event or field a phone uses, narrows what a method
 *    accepts, or makes an input newly required/strict (rules R1/R2 of the plan);
 *  - the contract tests replay the last `COMPAT_CONTRACT.window` snapshots as fake Macs against the current phone-core client;
 *  - the same snapshots are the decoders of the last releases' phones, checked against what the current host sends (`validate`/`samples`).
 *
 * Plain data and pure functions; imports zod only to turn schemas into JSON Schema. Not used by any app bundle.
 */

export type JsonSchema = { [k: string]: unknown };

export interface SnapshotMethod { params: JsonSchema; result: JsonSchema }

export interface ProtocolSnapshot {
  format: 1;
  /** The release (`0.1.59`). */
  version: string;
  protocol: number;
  /** Methods the Mac let a phone call (`PHONE_REMOTE.methods`); empty before phones existed. */
  phoneMethods: string[];
  /** Events a phone receives (`PHONE_REMOTE.events`). */
  phoneEvents: string[];
  /** Params (what a Mac accepts, `io: input`) and result (what it sends, `io: output`) of each phone method that existed. */
  methods: Record<string, SnapshotMethod>;
  /** The payload of each phone event (what the Mac sends). */
  events: Record<string, JsonSchema>;
}

export interface SnapshotSource {
  version: string;
  protocol: number;
  phoneMethods: readonly string[];
  phoneEvents: readonly string[];
  methods: Record<string, { params: z.ZodType; result: z.ZodType }>;
  events: Record<string, z.ZodType>;
}

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema =>
  z.toJSONSchema(schema, { io, unrepresentable: 'any', cycles: 'ref', reused: 'inline', target: 'draft-2020-12' }) as JsonSchema;

/** Strips the `$schema` key and sorts nothing: the output of a given zod version is stable, and a diff of the fixture shows real changes. */
const clean = (s: JsonSchema): JsonSchema => {
  const { $schema: _ignored, ...rest } = s;
  return rest;
};

export function snapshotOf(src: SnapshotSource): ProtocolSnapshot {
  const methods: Record<string, SnapshotMethod> = {};
  for (const name of src.phoneMethods) {
    const m = src.methods[name];
    if (m) methods[name] = { params: clean(jsonSchema(m.params, 'input')), result: clean(jsonSchema(m.result, 'output')) };
  }
  const events: Record<string, JsonSchema> = {};
  for (const name of src.phoneEvents) {
    const e = src.events[name];
    if (e) events[name] = clean(jsonSchema(e, 'output'));
  }
  return { format: 1, version: src.version, protocol: src.protocol, phoneMethods: [...src.phoneMethods], phoneEvents: [...src.phoneEvents], methods, events };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Schema diff
// ---------------------------------------------------------------------------------------------------------------------------------

export interface CompatProblem {
  /** Stable key a `DEPRECATIONS` row names, e.g. `session.list.result[].status`, `event:attention.changed.items[].title`, `method:session.list`. */
  key: string;
  message: string;
}

type Dir = 'input' | 'output';
const obj = (v: unknown): JsonSchema | undefined => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonSchema) : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');

class Resolver {
  constructor(private readonly root: JsonSchema) {}
  resolve(s: JsonSchema, depth = 0): JsonSchema {
    const ref = s.$ref;
    if (typeof ref !== 'string' || depth > 20) return s;
    if (ref === '#') return this.resolve(this.root, depth + 1);
    const m = /^#\/\$defs\/(.+)$/.exec(ref);
    const def = m ? obj(obj(this.root.$defs)?.[m[1]!]) : undefined;
    return def ? this.resolve(def, depth + 1) : s;
  }
}

const typeSet = (s: JsonSchema): string[] => {
  if ('const' in s) return [`const:${JSON.stringify(s.const)}`];
  if (Array.isArray(s.enum)) return ['enum'];
  const t = s.type;
  if (t === 'object') {
    // A member of a discriminated union is told apart by its constant `type` / `kind`.
    const props = obj(s.properties) ?? {};
    for (const key of ['type', 'kind']) {
      const d = obj(props[key]);
      if (d && 'const' in d) return [`object:${key}=${JSON.stringify(d.const)}`];
    }
  }
  return typeof t === 'string' ? [t] : strs(t);
};

const isNumeric = (t: string): boolean => t === 'number' || t === 'integer';
const isScalar = (t: string): boolean => t === 'string' || t === 'number' || t === 'integer' || t === 'boolean' || t === 'enum';

/** Can a value of type `f` be read where `t` is expected? (A constant or an enum is a string/number/boolean; integer is a number; `number` is not an `integer`.) */
function fits(f: string, t: string): boolean {
  if (f === t) return true;
  if (isNumeric(f) && isNumeric(t)) return !(f === 'number' && t === 'integer');
  if (f.startsWith('const:')) return isScalar(t);
  if (f === 'enum') return t === 'string' || t === 'number' || t === 'integer' || t.startsWith('const:');
  return false;
}

/** Output: every type the Mac may now send must be one the old reader expected (new fits old). Input: every type the old sender sent must still be accepted (old fits new). */
function typesCompatible(oldTypes: string[], newTypes: string[], dir: Dir): boolean {
  if (oldTypes.length === 0 || newTypes.length === 0) return true;
  const [from, to] = dir === 'output' ? [newTypes, oldTypes] : [oldTypes, newTypes];
  return from.every((f) => to.some((t) => fits(f, t) || (dir === 'output' && t === 'enum' && f.startsWith('const:'))));
}

function variants(s: JsonSchema): JsonSchema[] {
  const u = arr(s.anyOf ?? s.oneOf).map(obj).filter((x): x is JsonSchema => x !== undefined);
  return u.length > 0 ? u : [s];
}

/**
 * Compares `old` (what a released peer expects) with `cur` (what this build does).
 *  - `output` (results, events: what the Mac sends): a field the old reader knew may not go away or become optional, its type may not change.
 *    New fields and wider enums are allowed (rule R1/R3).
 *  - `input` (params: what the Mac accepts): a field may not become required, an enum may not shrink, the type may not change, and the
 *    object may not become strict. New optional fields are allowed (R2).
 */
function diffNode(oldS: JsonSchema, curS: JsonSchema, dir: Dir, path: string, ro: Resolver, rc: Resolver, out: CompatProblem[], seen: Set<string>, base: string): void {
  const o = ro.resolve(oldS);
  const c = rc.resolve(curS);
  const guard = `${path}|${o.$ref ?? ''}|${c.$ref ?? ''}`;
  if (seen.has(guard) || path.length > 400) return;
  seen.add(guard);
  const add = (message: string): void => { out.push({ key: `${base}${path}`, message }); };

  const ov = variants(o);
  const cv = variants(c);
  if (ov.length > 1 || cv.length > 1) {
    // Unions: every option of the side that matters (output: the new one, input: the old one) needs a counterpart on the other side.
    const [pool, against, rp, ra] = dir === 'output' ? [cv, ov, rc, ro] : [ov, cv, ro, rc];
    for (const p of pool) {
      const t = typeSet(rp.resolve(p));
      const mate = against.find((a) => {
        const ta = typeSet(ra.resolve(a));
        return t.length === 0 || ta.length === 0 || t.some((x) => ta.some((y) => fits(x, y) || fits(y, x)));
      });
      if (!mate) { add(dir === 'output' ? `the Mac may now send ${t.join('/')}, which an older phone does not expect` : `the Mac no longer accepts ${t.join('/')}, which an older phone sends`); continue; }
      const [oo, cc] = dir === 'output' ? [mate, p] : [p, mate];
      diffNode(oo, cc, dir, path, ro, rc, out, seen, base);
    }
    return;
  }

  const ot = typeSet(o);
  const ct = typeSet(c);
  if (!typesCompatible(ot, ct, dir)) { add(`type changed from ${ot.join('/')} to ${ct.join('/')}`); return; }

  if (dir === 'input' && Array.isArray(o.enum) && Array.isArray(c.enum)) {
    const have = new Set(c.enum.map((v) => JSON.stringify(v)));
    const lost = o.enum.filter((v) => !have.has(JSON.stringify(v)));
    if (lost.length > 0) add(`no longer accepts ${lost.map((v) => JSON.stringify(v)).join(', ')}`);
  }

  const op = obj(o.properties);
  const cp = obj(c.properties);
  if (op && cp) {
    const oreq = new Set(strs(o.required));
    const creq = new Set(strs(c.required));
    if (dir === 'input' && c.additionalProperties === false && o.additionalProperties !== false) add('is now strict (an extra field from an older phone is refused)');
    for (const name of Object.keys(op)) {
      const child = `${path}.${name}`;
      if (!(name in cp)) {
        if (dir === 'output') out.push({ key: `${base}${child}`, message: 'field removed or renamed' });
        else if (c.additionalProperties === false) out.push({ key: `${base}${child}`, message: 'field removed (an older phone still sends it and the Mac is strict)' });
        continue;
      }
      if (dir === 'output' && oreq.has(name) && !creq.has(name)) out.push({ key: `${base}${child}`, message: 'was always sent, is now optional' });
      diffNode(op[name] as JsonSchema, cp[name] as JsonSchema, dir, child, ro, rc, out, seen, base);
    }
    if (dir === 'input') {
      for (const name of creq) if (!oreq.has(name)) out.push({ key: `${base}${path}.${name}`, message: 'is now required (an older phone does not send it)' });
    }
  }

  const oi = obj(o.items);
  const ci = obj(c.items);
  if (oi && ci) diffNode(oi, ci, dir, `${path}[]`, ro, rc, out, seen, base);
  const orec = obj(o.additionalProperties);
  const crec = obj(c.additionalProperties);
  if (orec && crec) diffNode(orec, crec, dir, `${path}{}`, ro, rc, out, seen, base);
  const opx = arr(o.prefixItems);
  const cpx = arr(c.prefixItems);
  if (opx.length > 0 && cpx.length > 0) {
    if (cpx.length < opx.length && dir === 'output') add('a tuple lost an element');
    opx.forEach((x, i) => { const y = cpx[i]; if (obj(x) && obj(y)) diffNode(x as JsonSchema, y as JsonSchema, dir, `${path}[${i}]`, ro, rc, out, seen, base); });
  }
}

export function snapshotProblems(old: ProtocolSnapshot, cur: ProtocolSnapshot): CompatProblem[] {
  const out: CompatProblem[] = [];
  for (const name of old.phoneMethods) {
    if (!cur.phoneMethods.includes(name) || !cur.methods[name]) {
      if (old.methods[name]) out.push({ key: `method:${name}`, message: 'method removed or renamed (a phone may still call it)' });
      continue;
    }
    const om = old.methods[name];
    if (!om) continue;
    const cm = cur.methods[name]!;
    diffNode(om.params, cm.params, 'input', '.params', new Resolver(om.params), new Resolver(cm.params), out, new Set(), `${name}`);
    diffNode(om.result, cm.result, 'output', '.result', new Resolver(om.result), new Resolver(cm.result), out, new Set(), `${name}`);
  }
  for (const name of old.phoneEvents) {
    if (!cur.phoneEvents.includes(name) || !cur.events[name]) {
      if (old.events[name]) out.push({ key: `event:${name}`, message: 'event removed or renamed (a phone may still listen for it)' });
      continue;
    }
    const oe = old.events[name];
    if (!oe) continue;
    diffNode(oe, cur.events[name]!, 'output', '.payload', new Resolver(oe), new Resolver(cur.events[name]!), out, new Set(), `event:${name}`);
  }
  return out;
}

/** A problem is allowed when a `DEPRECATIONS` row names its key and the release it may go after (`removeAfter`) has shipped (`newestShipped`). */
export function allowedByDeprecation(p: CompatProblem, newestShipped: string, list: readonly Deprecation[] = DEPRECATIONS): boolean {
  return list.some((d) => (p.key === d.name || p.key.startsWith(`${d.name}.`) || p.key.startsWith(`${d.name}[`)) && compareVersions(newestShipped, d.removeAfter) >= 0);
}

/** What fails CI: the problems of `cur` against the newest recorded release, minus the ones a past-due deprecation allows. */
/** A new output-union value is allowed only when that key is listed. A value the Mac no longer accepts still fails. */
export function allowedAdditiveOutput(p: CompatProblem, rows: readonly { key: string }[] = ADDITIVE_OUTPUT_UNIONS): boolean {
  return p.message.startsWith('the Mac may now send') && rows.some((r) => r.key === p.key);
}

export function snapshotDiff(old: ProtocolSnapshot, cur: ProtocolSnapshot, list: readonly Deprecation[] = DEPRECATIONS): CompatProblem[] {
  return snapshotProblems(old, cur).filter((p) => !allowedByDeprecation(p, old.version, list) && !allowedAdditiveOutput(p));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Samples and a small validator for the JSON Schema that zod writes
// ---------------------------------------------------------------------------------------------------------------------------------

const ISO = '2026-01-01T00:00:00.000Z';

/** One character from a JSON Schema class such as `A-Za-z0-9_-`. A negated class must be a character the class accepts. */
function classChar(cls: string): string {
  if (cls.startsWith('^')) {
    const re = new RegExp(`^[${cls}]$`);
    for (const cand of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-') {
      if (re.test(cand)) return cand;
    }
    return 'x';
  }
  const range = cls.match(/([A-Za-z0-9])-([A-Za-z0-9])/);
  if (range) return range[1]!;
  const lit = cls.replace(/\\(.)/g, '$1').replace(/-/g, '');
  return lit[0] ?? 'a';
}

/**
 * A string that matches a zod `pattern` the snapshot recorded. Covers literals, escapes, a character class with `{n}`, `{n,m}`,
 * `+` or `*`, and a plain group with the same counts or `?`. Returns undefined when the pattern is outside that subset, so the caller falls back to a plain string.
 */
export function stringMatching(pattern: string): string | undefined {
  let p = pattern;
  if (p.startsWith('^')) p = p.slice(1);
  if (p.endsWith('$')) p = p.slice(0, -1);
  let out = '';
  for (let i = 0; i < p.length;) {
    if (p[i] === '\\') {
      if (i + 1 >= p.length) return undefined;
      out += p[i + 1];
      i += 2;
      continue;
    }
    if (p[i] === '[') {
      const end = p.indexOf(']', i + 1);
      if (end < 0) return undefined;
      const ch = classChar(p.slice(i + 1, end));
      i = end + 1;
      let n = 1;
      const q = /^\{(\d+)(?:,(\d+))?\}/.exec(p.slice(i));
      if (q) { n = Number(q[1]); i += q[0].length; }
      else if (p[i] === '+') { n = 1; i += 1; }
      else if (p[i] === '*') { n = 0; i += 1; }
      out += ch.repeat(n);
      continue;
    }
    if (p[i] === '(') {
      // IDX-1554: a plain group, as in the language tag `[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*`. `*` and `?` take it zero times; otherwise once (or `{n}` times).
      let depth = 1; let end = i + 1;
      for (; end < p.length && depth > 0; end++) {
        if (p[end] === '\\') { end++; continue; }
        if (p[end] === '(') depth++;
        else if (p[end] === ')') depth--;
      }
      if (depth !== 0) return undefined;
      let inner = p.slice(i + 1, end - 1);
      if (inner.startsWith('?:')) inner = inner.slice(2);
      else if (inner.startsWith('?')) return undefined;
      if (inner.includes('|')) return undefined;
      i = end;
      let n = 1;
      const q = /^\{(\d+)(?:,(\d+))?\}/.exec(p.slice(i));
      if (q) { n = Number(q[1]); i += q[0].length; }
      else if (p[i] === '+') { n = 1; i += 1; }
      else if (p[i] === '*' || p[i] === '?') { n = 0; i += 1; }
      if (n > 0) {
        const made = stringMatching(inner);
        if (made === undefined) return undefined;
        out += made.repeat(n);
      }
      continue;
    }
    if ('+*?{.)|'.includes(p[i]!)) return undefined;
    out += p[i];
    i += 1;
  }
  return out;
}

function stringFor(s: JsonSchema): string {
  const fmt = s.format;
  if (fmt === 'date-time') return ISO;
  if (fmt === 'email') return 'a@example.com';
  if (fmt === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (fmt === 'uri' || fmt === 'url') return 'https://example.com/';
  if (typeof s.pattern === 'string') {
    const made = stringMatching(s.pattern);
    const minLen = typeof s.minLength === 'number' ? s.minLength : undefined;
    if (made !== undefined && (minLen === undefined || made.length >= minLen)) return made;
  }
  const min = typeof s.minLength === 'number' ? s.minLength : 1;
  return 'x'.repeat(Math.max(1, min));
}

/**
 * A value that satisfies `schema`. `pick` chooses which option a choice point takes (the k-th enum value or union branch, modulo the
 * count), so `samples` can walk every value of every enum: the way a newly added enum value reaches an older strict phone.
 */
export function sample(schema: JsonSchema, pick = 0, root: JsonSchema = schema, depth = 0): unknown {
  const s = new Resolver(root).resolve(schema);
  if (depth > COMPAT_CONTRACT.maxDepth) return undefined;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[pick % s.enum.length];
  const u = arr(s.anyOf ?? s.oneOf).map(obj).filter((x): x is JsonSchema => x !== undefined);
  if (u.length > 0) {
    // Prefer non-null branches at pick 0 so a nullable field still gets a realistic value; later picks reach the null one.
    const order = u.length > 1 ? [...u.filter((x) => x.type !== 'null'), ...u.filter((x) => x.type === 'null')] : u;
    return sample(order[pick % order.length]!, Math.floor(pick / order.length), root, depth + 1);
  }
  const all = arr(s.allOf).map(obj).filter((x): x is JsonSchema => x !== undefined);
  if (all.length > 0) {
    const parts = all.map((x) => sample(x, pick, root, depth + 1));
    return Object.assign({}, ...parts.filter((p) => p !== null && typeof p === 'object' && !Array.isArray(p)));
  }
  const t = Array.isArray(s.type) ? (s.type.find((x) => x !== 'null') ?? 'null') : s.type;
  switch (t) {
    case 'string': return stringFor(s);
    case 'integer': case 'number': {
      const min = typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 0;
      return Number.isFinite(min) ? Math.max(min, 0) : 0;
    }
    case 'boolean': return pick % 2 === 0;
    case 'null': return null;
    case 'array': {
      if (arr(s.prefixItems).length > 0) return arr(s.prefixItems).map((x, i) => sample(x as JsonSchema, pick, root, depth + 1 + i * 0));
      const items = obj(s.items);
      const n = typeof s.minItems === 'number' ? s.minItems : 1;
      return items ? Array.from({ length: Math.max(n, 1) }, (_, i) => sample(items, pick + i, root, depth + 1)) : [];
    }
    case 'object': {
      const props = obj(s.properties) ?? {};
      const required = new Set(strs(s.required));
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) {
        const val = sample(v as JsonSchema, pick, root, depth + 1);
        if (required.has(k) || val !== undefined) o[k] = val;
      }
      const rec = obj(s.additionalProperties);
      if (rec && Object.keys(props).length === 0) o.k = sample(rec, pick, root, depth + 1);
      return o;
    }
    default: return {};
  }
}

/** How many samples cover every choice in `schema`: the largest enum or union found (bounded by `COMPAT_CONTRACT.maxSamples`). */
export function choiceCount(schema: JsonSchema, root: JsonSchema = schema, depth = 0, seen = new Set<unknown>()): number {
  const s = new Resolver(root).resolve(schema);
  if (depth > COMPAT_CONTRACT.maxDepth || seen.has(s)) return 1;
  seen.add(s);
  let n = 1;
  if (Array.isArray(s.enum)) n = Math.max(n, s.enum.length);
  const u = arr(s.anyOf ?? s.oneOf);
  if (u.length > 0) n = Math.max(n, u.length);
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) for (const x of arr(s[key])) { const o = obj(x); if (o) n = Math.max(n, choiceCount(o, root, depth + 1, seen)); }
  const props = obj(s.properties);
  if (props) for (const v of Object.values(props)) { const o = obj(v); if (o) n = Math.max(n, choiceCount(o, root, depth + 1, seen)); }
  const items = obj(s.items);
  if (items) n = Math.max(n, choiceCount(items, root, depth + 1, seen));
  const rec = obj(s.additionalProperties);
  if (rec) n = Math.max(n, choiceCount(rec, root, depth + 1, seen));
  return Math.min(n, COMPAT_CONTRACT.maxSamples);
}

export function samples(schema: JsonSchema): unknown[] {
  const n = choiceCount(schema);
  return Array.from({ length: n }, (_, k) => sample(schema, k));
}

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/**
 * Validates `value` against zod's JSON Schema (the subset zod emits). Returns the problems (empty = valid). Extra fields are ignored
 * unless `strict` (a phone's zod object strips them, so an added field never fails a reader); lengths and ranges are not checked.
 */
export function validate(schema: JsonSchema, value: unknown, root: JsonSchema = schema, path = '$', depth = 0): string[] {
  const s = new Resolver(root).resolve(schema);
  if (depth > 30) return [];
  if ('const' in s) return JSON.stringify(s.const) === JSON.stringify(value) ? [] : [`${path}: expected ${JSON.stringify(s.const)}, got ${JSON.stringify(value)}`];
  if (Array.isArray(s.enum)) return s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value)) ? [] : [`${path}: ${JSON.stringify(value)} is not one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')}`];
  const u = arr(s.anyOf ?? s.oneOf).map(obj).filter((x): x is JsonSchema => x !== undefined);
  if (u.length > 0) {
    const results = u.map((x) => validate(x, value, root, path, depth + 1));
    return results.some((r) => r.length === 0) ? [] : [`${path}: matches none of ${u.length} options (${results.map((r) => r[0]).filter(Boolean).slice(0, 2).join('; ')})`];
  }
  const out: string[] = [];
  for (const x of arr(s.allOf)) { const o = obj(x); if (o) out.push(...validate(o, value, root, path, depth + 1)); }
  const t = s.type;
  const types = typeof t === 'string' ? [t] : strs(t);
  if (types.length > 0) {
    const actual = typeOf(value);
    const ok = types.some((x) => x === actual || (x === 'number' && actual === 'integer'));
    if (!ok) return [...out, `${path}: expected ${types.join('/')}, got ${actual}`];
  }
  if (Array.isArray(value)) {
    const items = obj(s.items);
    const prefix = arr(s.prefixItems);
    value.forEach((v, i) => {
      const sch = prefix[i] !== undefined ? obj(prefix[i]) : items;
      if (sch) out.push(...validate(sch, v, root, `${path}[${i}]`, depth + 1));
    });
  } else if (value !== null && typeof value === 'object') {
    const props = obj(s.properties) ?? {};
    const rec = obj(s.additionalProperties);
    for (const k of strs(s.required)) if (!(k in (value as object)) || (value as Record<string, unknown>)[k] === undefined) out.push(`${path}.${k}: missing`);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const sch = obj(props[k]) ?? (Object.keys(props).length === 0 ? rec : undefined);
      if (sch && v !== undefined) out.push(...validate(sch, v, root, `${path}.${k}`, depth + 1));
    }
  }
  return out;
}

/** `validate`, where an array item that does not fit is dropped (how a phone with open enums reads a list) instead of failing the whole value. */
export function validateLenient(schema: JsonSchema, value: unknown): { problems: string[]; dropped: number } {
  let dropped = 0;
  const walk = (sch: JsonSchema, v: unknown, root: JsonSchema, depth: number): unknown => {
    const s = new Resolver(root).resolve(sch);
    if (depth > 30) return v;
    if (Array.isArray(v) && obj(s.items)) {
      const items = obj(s.items)!;
      const kept: unknown[] = [];
      for (const x of v) {
        if (validate(items, x, root).length === 0) kept.push(walk(items, x, root, depth + 1));
        else dropped += 1;
      }
      return kept;
    }
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const props = obj(s.properties) ?? {};
      const o: Record<string, unknown> = { ...(v as Record<string, unknown>) };
      for (const [k, sub] of Object.entries(props)) if (k in o && obj(sub)) o[k] = walk(sub as JsonSchema, o[k], root, depth + 1);
      return o;
    }
    return v;
  };
  const kept = walk(schema, value, schema, 0);
  return { problems: validate(schema, kept), dropped };
}
