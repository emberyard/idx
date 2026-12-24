import { z } from 'zod';

/**
 * IDX-1838: can a window of one build talk to an engine (host process) of an OLDER build? `PROTOCOL_VERSION` alone cannot say: it has always been 1 while
 * methods, events and fields are added every day. Each build carries its whole wire shape as `dist/wire.json` (written by `scripts/write-wire.mjs` when the
 * package is built, so reading it never runs another build's code), and `wireProblems` compares two of them.
 *
 * The one direction that matters: the CLIENT is the new build, the ENGINE the one still running.
 *  - What the engine sends must be readable: a field the client requires is always sent, with a type and values the client knows.
 *  - What the client sends must be accepted: the engine may not require something the client does not send, or expect another type.
 *  - Not problems (additive, the rule in config-compat.ts): a method, event, optional field or input value only the client knows. The window already treats
 *    an engine without a newer method as "nothing listed" (store/hydrate.ts); that feature starts working when the engine is replaced.
 * A changed MEANING with the same shape cannot be seen here: that is what bumping `PROTOCOL_VERSION` is for.
 */
export interface WireShape {
  format: 1;
  protocol: number;
  methods: Record<string, { params: unknown; result: unknown }>;
  events: Record<string, unknown>;
}

export const WIRE_FILE = 'wire.json';

type Node = Record<string, unknown>;
const obj = (v: unknown): Node | undefined => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function wireShapeOf(src: { protocol: number; methods: Record<string, { params: z.ZodType; result: z.ZodType }>; events: Record<string, z.ZodType> }): WireShape {
  const json = (s: z.ZodType, io: 'input' | 'output'): unknown => z.toJSONSchema(s, { io, unrepresentable: 'any', cycles: 'ref', reused: 'inline' });
  return {
    format: 1,
    protocol: src.protocol,
    methods: Object.fromEntries(Object.entries(src.methods).map(([k, m]) => [k, { params: json(m.params, 'input'), result: json(m.result, 'output') }])),
    events: Object.fromEntries(Object.entries(src.events).map(([k, e]) => [k, json(e, 'output')])),
  };
}

/** A shape read from disk, or null for anything that is not one (a missing or unreadable file is "cannot say", never "fits"). */
export function parseWireShape(text: string): WireShape | null {
  try {
    const v = obj(JSON.parse(text));
    return v && v.format === 1 && typeof v.protocol === 'number' && obj(v.methods) && obj(v.events) ? (v as unknown as WireShape) : null;
  } catch { return null; }
}

/** One schema with its document, so `#/$defs/…` resolves. */
interface At { node: Node; root: Node }
const at = (v: unknown, root?: Node): At => { const node = obj(v) ?? {}; return { node, root: root ?? node }; };
function resolve(s: At): At {
  let node = s.node;
  for (let i = 0; i < 20 && typeof node.$ref === 'string'; i++) {
    const name = /^#\/\$defs\/(.+)$/.exec(node.$ref)?.[1];
    const next = node.$ref === '#' ? s.root : name ? obj(obj(s.root.$defs)?.[name]) : undefined;
    if (!next) break;
    node = next;
  }
  return { node, root: s.root };
}
const branches = (s: At): At[] => {
  const r = resolve(s);
  const u = arr(r.node.anyOf ?? r.node.oneOf);
  return u.length > 0 ? u.flatMap((x) => branches(at(x, r.root))) : [r];
};
/** No constraint at all (`z.unknown()`, a value JSON Schema cannot describe): accepts and may be anything. */
const isAny = (n: Node): boolean => n.type === undefined && n.enum === undefined && !('const' in n) && n.properties === undefined && n.allOf === undefined;
const typesOf = (n: Node): string[] => (typeof n.type === 'string' ? [n.type] : arr(n.type).filter((t): t is string => typeof t === 'string'));
const valuesOf = (n: Node): string[] | null => ('const' in n ? [JSON.stringify(n.const)] : Array.isArray(n.enum) ? n.enum.map((v) => JSON.stringify(v)) : null);

/**
 * Why a value written by `from` might not be readable by `to`; null = always readable. `lenient` (what the client sends): a value or option only the sender
 * knows is that one newer choice, refused by the engine when it is used, so only what is sent every time counts.
 */
function mismatch(from: At, to: At, lenient: boolean, path: string, seen: Seen): string | null {
  // Each pair of schemas is compared once; a pair met again inside itself (a recursive schema) adds nothing new.
  let row = seen.get(from.node);
  if (!row) { row = new Map(); seen.set(from.node, row); }
  const known = row.get(to.node);
  if (known !== undefined) return known;
  row.set(to.node, null);
  const why = compare(from, to, lenient, path, seen);
  row.set(to.node, why);
  return why;
}

type Seen = Map<Node, Map<Node, string | null>>;

function compare(from: At, to: At, lenient: boolean, path: string, seen: Seen): string | null {
  const tos = branches(to);
  if (tos.some((t) => isAny(t.node))) return null;
  const fits = branches(from).map((f) => {
    let first: string | null = null;
    for (const t of tos) {
      const why = one(f, t, lenient, path, seen);
      if (why === null) return null;
      first ??= why;
      // The reason worth reading is the one from the option meant for this value (same discriminator), not the first option tried.
      if (sameKind(f.node, t.node)) first = why;
    }
    return first;
  });
  const bad = fits.filter((x): x is string => x !== null);
  if (bad.length === 0 || (lenient && bad.length < fits.length)) return null;
  return bad[0]!;
}

function sameKind(a: Node, b: Node): boolean {
  const pa = obj(a.properties); const pb = obj(b.properties);
  if (!pa || !pb) return false;
  const tag = Object.keys(pa).find((k) => 'const' in (obj(pa[k]) ?? {}) && 'const' in (obj(pb[k]) ?? {}));
  return tag !== undefined && JSON.stringify(obj(pa[tag])!.const) === JSON.stringify(obj(pb[tag])!.const);
}

function one(f: At, t: At, lenient: boolean, path: string, seen: Seen): string | null {
  if (isAny(f.node)) return isAny(t.node) ? null : `${path}: may be anything, a set type is expected`;
  const want = valuesOf(t.node);
  const have = valuesOf(f.node);
  if (want) {
    if (!have) return `${path}: any ${typesOf(f.node).join('/') || 'value'}, only ${want.length} known values are expected`;
    const extra = have.filter((v) => !want.includes(v));
    return extra.length === 0 || (lenient && extra.length < have.length) ? null : `${path}: ${extra.slice(0, 3).join(', ')} is not known`;
  }
  const toTypes = typesOf(t.node);
  const fromTypes = have ? have.map((v) => { const x: unknown = JSON.parse(v); return x === null ? 'null' : typeof x; }) : typesOf(f.node);
  const typeOk = (x: string): boolean => toTypes.length === 0 || toTypes.includes(x) || (x === 'integer' && toTypes.includes('number')) || (have !== null && x === 'number' && toTypes.includes('integer'));
  const wrong = fromTypes.find((x) => !typeOk(x));
  if (wrong !== undefined) return `${path}: ${wrong}, expected ${toTypes.join('/')}`;

  const fp = obj(f.node.properties) ?? {};
  const tp = obj(t.node.properties);
  if (tp) {
    const sent = new Set(arr(f.node.required));
    for (const name of arr(t.node.required) as string[]) {
      if (!(name in fp)) return `${path}.${name}: needed, not sent`;
      if (!sent.has(name)) return `${path}.${name}: needed, sent only sometimes`;
    }
    for (const name of Object.keys(fp)) {
      if (!(name in tp)) {
        // A strict reader refuses the whole message over a field it does not know; that matters only when the field is always there.
        if (lenient && t.node.additionalProperties === false && sent.has(name)) return `${path}.${name}: always sent, refused`;
        continue;
      }
      const why = mismatch(at(fp[name], f.root), at(tp[name], t.root), lenient, `${path}.${name}`, seen);
      // An optional field the client may leave out is one newer use, not every call.
      if (why !== null && !(lenient && !sent.has(name))) return why;
    }
  }
  const pairs: [unknown, unknown, string][] = [[f.node.items, t.node.items, '[]'], [f.node.additionalProperties, t.node.additionalProperties, '{}']];
  arr(f.node.prefixItems).forEach((x, i) => { pairs.push([x, arr(t.node.prefixItems)[i], `[${i}]`]); });
  for (const [a, b, mark] of pairs) {
    if (!obj(a) || !obj(b)) continue;
    const why = mismatch(at(a, f.root), at(b, t.root), lenient, `${path}${mark}`, seen);
    if (why !== null) return why;
  }
  return null;
}

/** Everything that would break; empty = the new windows can use the running engine. */
export function wireProblems(client: WireShape, engine: WireShape): string[] {
  if (client.protocol !== engine.protocol) return [`protocol ${engine.protocol} is not ${client.protocol}`];
  const out: string[] = [];
  for (const [name, c] of Object.entries(client.methods)) {
    const e = engine.methods[name];
    if (!e) continue; // additive: see above
    const sends = mismatch(at(c.params), at(e.params), true, `${name} call`, new Map());
    if (sends !== null) out.push(sends);
    const reads = mismatch(at(e.result), at(c.result), false, `${name} answer`, new Map());
    if (reads !== null) out.push(reads);
  }
  for (const [name, c] of Object.entries(client.events)) {
    const e = engine.events[name];
    if (e === undefined) continue;
    const reads = mismatch(at(e), at(c), false, `${name} event`, new Map());
    if (reads !== null) out.push(reads);
  }
  return out;
}
