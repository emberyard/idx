// IDX-730: shape comparison for the fake CLI drift check (scripts/drift-fakes.mjs). Pure functions, no I/O: unit-tested in
// packages/protocol/test/drift-fakes.test.ts. A "bucket" holds what one message kind looks like: every path that appeared, the
// JSON types seen there, and the values seen at enum-like keys. Capture buckets and fake buckets are compared key by key.

/** Keys whose string values are an enum (a closed set the CLI chooses from), so a value the fake invents or never sends is drift. */
export const ENUM_KEYS = new Set(['stopReason', 'stop_reason', 'sessionUpdate', 'kind', 'status', 'type', 'subtype', 'outcome']);

export const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

const newBucket = () => ({ count: 0, paths: new Map(), enums: new Map() });
const addTo = (map, key, val) => { const s = map.get(key) ?? new Set(); s.add(val); map.set(key, s); };

/**
 * Record the shape of `value` into `bucket`. Arrays collapse to `path[]`. `dynamicKeys` names objects whose KEYS are data (a model id,
 * a tool name): their children are recorded under `path.<key>` so two different ids still line up.
 */
export function addShape(bucket, value, path = '', dynamicKeys = []) {
  const t = typeOf(value);
  if (path) addTo(bucket.paths, path, t);
  if (t === 'array') { for (const el of value) addShape(bucket, el, `${path}[]`, dynamicKeys); return; }
  if (t === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const dyn = dynamicKeys.includes(path);
      const child = path ? `${path}.${dyn ? '<key>' : k}` : k;
      if (!dyn && ENUM_KEYS.has(k) && typeof v === 'string') addTo(bucket.enums, child, v);
      addShape(bucket, v, child, dynamicKeys);
    }
    return;
  }
}

/** The kind of a JSON-RPC message: `<method>#result|#error` for an answer, `<method>` or `<method>:<sessionUpdate>` for a notification or server request. */
export function messageKey(msg, methodOfId) {
  if (msg.method !== undefined) {
    const u = msg.params?.update;
    const d = u && typeof u.sessionUpdate === 'string' ? `:${u.sessionUpdate}` : '';
    return { key: `${msg.method}${d}`, body: msg.params ?? {} };
  }
  if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
    const m = methodOfId(msg.id);
    if (!m) return null;
    return msg.error !== undefined ? { key: `${m}#error`, body: msg.error } : { key: `${m}#result`, body: msg.result };
  }
  return null;
}

/** buckets: Map<key, bucket>. Adds one message (already keyed). Session ids and other per-run data are values, never paths, so nothing to scrub. */
export function collect(buckets, key, body, dynamicKeys = []) {
  const b = buckets.get(key) ?? newBucket();
  b.count += 1;
  addShape(b, body, '', dynamicKeys);
  buckets.set(key, b);
}

/** Which paths of a message kind the comparison looks at (a fixture that holds only part of a message, e.g. Claude's result usage). */
const inScope = (path, scope) => !scope || scope.some((p) => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`));

const typesText = (s) => [...s].sort().join('|');
const compatible = (fakeTypes, capTypes) => [...fakeTypes].every((t) => capTypes.has(t));

/**
 * Compare capture buckets with fake buckets. Returns findings `{ id, text }`; `id` is `<check>|<key>|<path-or-value>` and is what the
 * allow list names. Checks:
 *   fake-never-sends   a message kind the capture has and the fake never produced
 *   fake-invents       a message kind the fake produced and the capture never had
 *   field-missing      a path the capture shows that the fake never sends
 *   field-extra        a path the fake sends that the capture never shows
 *   type-mismatch      the JSON type at a path differs
 *   enum-missing       a value the capture has at an enum key that the fake never sends
 *   enum-invented      a value the fake sends at an enum key that the capture never has
 */
/**
 * Two deliberate relaxations, because the real CLIs send a lot of vendor telemetry that no client reads and no fake should copy:
 *   - a path inside a `_meta` object that only the capture has is not "missing" (but a `_meta` field only the fake sends, a type and an enum value still count);
 *   - a message kind whose method starts with one of `vendorPrefixes` (Grok's `_x.ai/`) that only the capture has is not "never sent".
 */
export const VENDOR_PREFIXES = ['_x.ai/'];
const inMeta = (p) => p.split('.').some((seg) => seg === '_meta' || seg.startsWith('_meta['));

export function compareBuckets(cap, fake, { scope, kinds, vendorPrefixes = VENDOR_PREFIXES } = {}) {
  const out = [];
  const keys = new Set([...cap.keys(), ...fake.keys()]);
  for (const key of [...keys].sort()) {
    if (kinds && !kinds.includes(key)) continue;
    const c = cap.get(key); const f = fake.get(key);
    if (c && !f) { if (vendorPrefixes.some((v) => key.startsWith(v))) continue; out.push({ id: `fake-never-sends|${key}|`, text: `the capture has "${key}" (${c.count}x) and the fake never sent it` }); continue; }
    if (f && !c) { out.push({ id: `fake-invents|${key}|`, text: `the fake sent "${key}" (${f.count}x) and the capture never has it` }); continue; }
    const paths = new Set([...c.paths.keys(), ...f.paths.keys()]);
    for (const p of [...paths].sort()) {
      if (!inScope(p, scope)) continue;
      const ct = c.paths.get(p); const ft = f.paths.get(p);
      if (ct && !ft) { if (!inMeta(p)) out.push({ id: `field-missing|${key}|${p}`, text: `${key}: capture has ${p} (${typesText(ct)}), fake never sends it` }); }
      else if (ft && !ct) out.push({ id: `field-extra|${key}|${p}`, text: `${key}: fake sends ${p} (${typesText(ft)}), capture never shows it` });
      else if (ct && ft && !compatible(ft, ct)) out.push({ id: `type-mismatch|${key}|${p}`, text: `${key}: ${p} is ${typesText(ft)} in the fake, ${typesText(ct)} in the capture` });
    }
    const enumPaths = new Set([...c.enums.keys(), ...f.enums.keys()]);
    for (const p of [...enumPaths].sort()) {
      if (!inScope(p, scope)) continue;
      const cv = c.enums.get(p) ?? new Set(); const fv = f.enums.get(p) ?? new Set();
      for (const v of [...cv].sort()) if (!fv.has(v) && f.paths.has(p)) out.push({ id: `enum-missing|${key}|${p}=${v}`, text: `${key}: ${p} is "${v}" in the capture, the fake never sends that value` });
      for (const v of [...fv].sort()) if (!cv.has(v) && c.paths.has(p)) out.push({ id: `enum-invented|${key}|${p}=${v}`, text: `${key}: ${p} is "${v}" in the fake, the capture never has that value` });
    }
  }
  return out;
}

/** `*` in an allow entry matches any run of characters. */
const globToRe = (g) => new RegExp(`^${g.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/**
 * Split findings into those still failing and those an allow entry covers. An entry that covers nothing is stale (the drift was fixed, or
 * the id is misspelt) and is reported, so the list can only shrink. `allow`: [{ id, reason }]; `id` may use `*`.
 */
export function applyAllow(findings, allow) {
  const res = allow.map((a) => ({ a, re: globToRe(a.id), used: 0 }));
  const failing = []; const allowed = [];
  for (const f of findings) {
    const hit = res.find((r) => r.re.test(f.id));
    if (hit) { hit.used += 1; allowed.push({ ...f, reason: hit.a.reason }); } else failing.push(f);
  }
  return { failing, allowed, stale: res.filter((r) => r.used === 0).map((r) => r.a) };
}

/** An allow entry must say why. */
export function badAllowEntries(allow) {
  return allow.filter((a) => typeof a.id !== 'string' || !a.id || typeof a.reason !== 'string' || a.reason.trim().length < 12);
}

/** Parse a capture file into messages the server sent: handles `{dir,msg[,proc]}` logs (Grok, Gemini), raw JSON-RPC lines (Cursor) and one JSON document. */
export function serverMessages(text, { rawMethodOfId } = {}) {
  const trimmed = text.trim();
  let docs;
  try { docs = [JSON.parse(trimmed)]; } catch { docs = trimmed.split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
  const methodByProc = new Map();
  const out = [];
  for (const d of docs) {
    if (d && d.msg && d.dir) {
      const proc = d.proc ?? '';
      const ids = methodByProc.get(proc) ?? new Map(); methodByProc.set(proc, ids);
      if (d.dir === 'out') { if (d.msg.method !== undefined && d.msg.id !== undefined) ids.set(d.msg.id, d.msg.method); continue; }
      out.push({ msg: d.msg, methodOfId: (id) => ids.get(id) });
    } else if (d && d.jsonrpc) {
      out.push({ msg: d, methodOfId: (id) => rawMethodOfId?.[id] });
    }
  }
  return out;
}
