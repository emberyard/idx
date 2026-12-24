/**
 * Ticket 1983: the worker that reads a large Claude transcript off the host's thread, in bounded memory. Source for `new Worker(…, { eval: true })`
 * (CommonJS), so it runs the same built, bundled and under tests.
 *
 * How it stays equal to the Agent SDK's own reader: the file is streamed into a copy in a temporary folder where every long string is cut to
 * its two ends plus a hash (same text = same stand-in), the SDK reads that copy (so rows, order, branch and compaction choice are the SDK's
 * own), and the long strings of the rows that are asked for are put back from the original file. Anything unresolved: the SDK reads the
 * original, still in this worker. So does a file compacted near its end, which the SDK already reads from there.
 */
export const TRANSCRIPT_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { file, configDir, dir, sid, tmp, sdk, from, bare, limits } = workerData;
const MARK = '\\u0001cut:';
const FOUND = /\\u0001cut:([0-9a-f]{40})\\u0001/;
const hashOf = (s) => createHash('sha1').update(s).digest('hex');

function walk(value, onString) {
  if (typeof value === 'string') return onString(value);
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) value[i] = walk(value[i], onString); return value; }
  if (value !== null && typeof value === 'object') { for (const k of Object.keys(value)) value[k] = walk(value[k], onString); return value; }
  return value;
}

/** A compaction near the end: the SDK itself then starts from it and never holds what came before. */
function compactedNearEnd() {
  const size = fs.statSync(file).size;
  const buf = Buffer.alloc(Math.min(size, limits.compactionScanBytes));
  if (buf.length === 0) return false;
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, size - buf.length); } finally { fs.closeSync(fd); }
  return buf.includes('"subtype":"compact_boundary"');
}

async function* lines() {
  let held = [];
  let at = 0;
  let start = 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: limits.chunkBytes })) {
    let from_ = 0;
    for (let nl = chunk.indexOf(10); nl >= 0; nl = chunk.indexOf(10, from_)) {
      held.push(chunk.subarray(from_, nl));
      const line = held.length === 1 ? held[0] : Buffer.concat(held);
      yield { line, start };
      held = [];
      from_ = nl + 1;
      start = at + from_;
    }
    if (from_ < chunk.length) held.push(chunk.subarray(from_));
    at += chunk.length;
  }
  if (held.length) yield { line: Buffer.concat(held), start };
}

async function slim(target, where) {
  const out = fs.openSync(target, 'w', 0o600);
  let pending = [];
  let size = 0;
  const flush = () => { if (pending.length) fs.writeSync(out, pending.join('')); pending = []; size = 0; };
  try {
    for await (const { line, start } of lines()) {
      let text = line.toString('utf8');
      if (text.includes('\\\\u0001cut:')) throw new Error('the transcript holds the stand-in mark itself');
      if (text.length > limits.longString) {
        let row;
        try { row = JSON.parse(text); } catch { row = undefined; }
        if (row !== undefined) {
          let cut = false;
          walk(row, (s) => {
            if (s.length <= limits.longString) return s;
            cut = true;
            const hash = hashOf(s);
            if (!where.has(hash)) where.set(hash, { start, length: line.length });
            return s.slice(0, limits.head) + MARK + hash + '\\u0001' + s.slice(-limits.tail);
          });
          if (cut) text = JSON.stringify(row);
        }
      }
      pending.push(text + '\\n');
      size += text.length;
      if (size > limits.chunkBytes) flush();
    }
    flush();
  } finally { fs.closeSync(out); }
}

/** The row the reply that holds \`uuid\` began with: the last prompt at or before it. 0 when it cannot be told. */
function windowStart(rows, uuid) {
  let at = rows.findIndex((r) => r.uuid === uuid);
  for (; at > 0; at--) {
    const r = rows[at];
    const c = r.message && r.message.content;
    if (r.type === 'user' && r.parent_tool_use_id === null && !(Array.isArray(c) && c.some((b) => b && b.type === 'tool_result'))) return at;
  }
  return 0;
}

function hydrate(rows, where) {
  const fd = fs.openSync(file, 'r');
  let last = -1;
  let strings = new Map();
  const load = (at) => {
    if (at.start === last) return;
    const buf = Buffer.allocUnsafe(at.length);
    if (fs.readSync(fd, buf, 0, at.length, at.start) !== at.length) throw new Error('the transcript changed while it was read');
    strings = new Map();
    walk(JSON.parse(buf.toString('utf8')), (s) => { if (s.length > limits.longString) strings.set(hashOf(s), s); return s; });
    last = at.start;
  };
  const whole = (s) => {
    const m = FOUND.exec(s);
    if (!m) return s;
    const at = where.get(m[1]);
    if (!at) throw new Error('a long text could not be put back');
    load(at);
    const full = strings.get(m[1]);
    // A string the SDK built around a stand-in (not the stand-in itself) is not one we can rebuild.
    if (full === undefined || s !== full.slice(0, limits.head) + m[0] + full.slice(-limits.tail)) throw new Error('a long text could not be put back');
    return full;
  };
  return { next: (i) => walk(rows[i], whole), close: () => fs.closeSync(fd) };
}

/** A row the caller only counts: its place in the chain, and what a caller still asks of old rows (compaction, a sub-agent's start). */
function thin(r) {
  if (r.isCompactSummary === true) return r;
  const out = { type: r.type, uuid: r.uuid, parent_tool_use_id: r.parent_tool_use_id };
  const c = r.type === 'assistant' && r.message && r.message.content;
  const tools = Array.isArray(c) ? c.filter((b) => b && b.type === 'tool_use') : [];
  if (tools.length) out.message = { content: tools.map((b) => ({ type: 'tool_use', name: b.name })) };
  return out;
}

function post(rows, begin, each) {
  let batch = [];
  let bytes = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = i < begin ? thin(rows[i]) : each ? each(i) : rows[i];
    rows[i] = undefined;
    batch.push(row);
    bytes += each && i >= begin ? JSON.stringify(row).length : 512;
    if (bytes >= limits.batchBytes || batch.length >= limits.batchRows) { parentPort.postMessage({ rows: batch }); batch = []; bytes = 0; }
  }
  parentPort.postMessage({ rows: batch, begin, done: true });
}

(async () => {
  const { getSessionMessages } = await import(pathToFileURL(sdk).href);
  const original = () => { process.env.CLAUDE_CONFIG_DIR = configDir; return getSessionMessages(sid, dir === undefined ? undefined : { dir }); };
  if (compactedNearEnd()) {
    const rows = await original();
    return post(rows, bare ? rows.length : from ? windowStart(rows, from) : 0, undefined);
  }
  try {
    const where = new Map();
    const folder = path.join(tmp, 'projects', path.basename(path.dirname(file)));
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    await slim(path.join(folder, sid + '.jsonl'), where);
    process.env.CLAUDE_CONFIG_DIR = tmp;
    const rows = await getSessionMessages(sid);
    const begin = bare ? rows.length : from ? windowStart(rows, from) : 0;
    const back = hydrate(rows, where);
    try { post(rows, begin, back.next); } finally { back.close(); }
  } catch (err) {
    // Anything unsure: what was sent is dropped by the host, and the SDK reads the original, still off the host's thread.
    parentPort.postMessage({ fallback: String((err && err.message) || err) });
    post(await original(), 0, undefined);
  }
})().catch((err) => parentPort.postMessage({ error: String((err && err.message) || err) }));
`;
