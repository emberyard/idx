// IDX-774: turn V8 / CDP precise coverage of the built bundles back into repo source files (file level, not lines).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const B64 = new Int8Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;

function decodeVlq(str, i) {
  let value = 0;
  let shift = 0;
  let c = 0;
  do {
    c = B64[str.charCodeAt(i++)];
    if (c < 0) break;
    value |= (c & 31) << shift;
    shift += 5;
  } while (c & 32);
  const neg = value & 1;
  value >>= 1;
  return { value: neg ? -value : value, i };
}

/** Source-map mappings → { line, col, src } (0-based). src -1 means the segment names no source. */
export function parseMappings(mappings) {
  const out = [];
  const lines = String(mappings ?? '').split(';');
  let src = 0;
  let ol = 0;
  let oc = 0;
  for (let line = 0; line < lines.length; line++) {
    if (!lines[line]) continue;
    let col = 0;
    for (const part of lines[line].split(',')) {
      if (!part) continue;
      let i = 0;
      const g = decodeVlq(part, i); i = g.i; col += g.value;
      if (i >= part.length) { out.push({ line, col, src: -1 }); continue; }
      const s = decodeVlq(part, i); i = s.i; src += s.value;
      const l = decodeVlq(part, i); i = l.i; ol += l.value;
      const o = decodeVlq(part, i); oc += o.value;
      out.push({ line, col, src });
    }
  }
  return out;
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function offsetAt(starts, line, col) {
  return (starts[line] ?? starts[starts.length - 1] ?? 0) + col;
}

/** Built file for a coverage script URL. Renderer pages are served from apps/renderer/dist over localhost. */
export function scriptPath(url, root) {
  if (!url || url.startsWith('node:') || url.startsWith('wasm:')) return null;
  if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
    try {
      const rel = decodeURIComponent(new URL(url).pathname).replace(/^\//, '');
      const candidate = join(root, 'apps/renderer/dist', rel);
      if (existsSync(candidate)) return candidate;
    } catch { return null; }
    return null;
  }
  if (url.startsWith('file://')) {
    try { return fileURLToPath(url); } catch { return null; }
  }
  if (url.startsWith('/')) return url;
  return null;
}

function readMap(jsPath, text) {
  const tail = text.slice(-800);
  const m = /[#@]\s*sourceMappingURL=(\S+)/.exec(tail);
  if (m) {
    if (m[1].startsWith('data:application/json')) {
      const comma = m[1].indexOf(',');
      const body = m[1].slice(comma + 1);
      const json = m[1].includes(';base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
      try { return { map: JSON.parse(json), mapPath: jsPath }; } catch { return null; }
    }
    if (!m[1].startsWith('data:')) {
      const mapPath = resolve(dirname(jsPath), m[1]);
      try { return { map: JSON.parse(readFileSync(mapPath, 'utf8')), mapPath }; } catch { return null; }
    }
  }
  const sib = `${jsPath}.map`;
  if (existsSync(sib)) {
    try { return { map: JSON.parse(readFileSync(sib, 'utf8')), mapPath: sib }; } catch { return null; }
  }
  return null;
}

/** Repo-relative path, or null when the source is not in this checkout. */
export function repoSource(source, map, mapPath, root) {
  if (!source || source.includes('\0') || source.startsWith('node:')) return null;
  let p = source;
  if (p.startsWith('file://')) {
    try { p = fileURLToPath(p); } catch { return null; }
  }
  if (!p.startsWith('/')) p = resolve(dirname(mapPath), map.sourceRoot ?? '', source);
  const rootSlash = root.endsWith('/') ? root : `${root}/`;
  if (p.startsWith(rootSlash)) p = p.slice(rootSlash.length);
  else {
    const hit = /(?:^|\/)((?:apps|packages)\/.*)$/.exec(p);
    p = hit ? hit[1] : '';
  }
  if (!p || p.includes('node_modules') || p.includes('/dist/') || p.includes('/out/')) return null;
  if (!/^(apps|packages)\/.+\.(tsx?|jsx?|mjs|cjs|css)$/.test(p)) return null;
  if (/\.test\.tsx?$/.test(p) || p.includes('/test/')) return null;
  return p;
}

function positiveRanges(script) {
  const ranges = [];
  for (const fn of script.functions ?? []) for (const r of fn.ranges ?? []) if (r.count > 0 && r.endOffset > r.startOffset) ranges.push(r);
  ranges.sort((a, b) => a.startOffset - b.startOffset);
  return ranges;
}

function offsetCovered(ranges, offset) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (offset < r.startOffset) hi = mid - 1;
    else if (offset >= r.endOffset) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Source files a coverage script actually executed.
 * `script` is one V8 entry ({ url, functions }). `text` is the generated file. `map` may be null.
 */
export function filesForScript(script, text, mapBundle, root) {
  const ranges = positiveRanges(script);
  if (ranges.length === 0) return [];
  if (!mapBundle?.map) return [];
  const sources = mapBundle.map.sources ?? [];
  const keep = (i) => repoSource(sources[i], mapBundle.map, mapBundle.mapPath, root);
  if (sources.length === 1) {
    const one = keep(0);
    return one ? [one] : [];
  }
  const starts = lineStarts(text);
  const hit = new Set();
  for (const seg of parseMappings(mapBundle.map.mappings)) {
    if (seg.src < 0) continue;
    const off = offsetAt(starts, seg.line, seg.col);
    if (!offsetCovered(ranges, off)) continue;
    const rel = keep(seg.src);
    if (rel) hit.add(rel);
  }
  return [...hit];
}

function scriptsOf(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.result)) return json.result;
  return [];
}

/** Every repo source file executed according to the coverage JSON files in `dir`. */
export function filesFromCoverageDir(dir, root) {
  const hit = new Set();
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    let json;
    try { json = JSON.parse(readFileSync(join(dir, name), 'utf8')); } catch { continue; }
    for (const script of scriptsOf(json)) {
      const path = scriptPath(script.url, root);
      if (!path || !existsSync(path)) continue;
      let text = '';
      try { text = readFileSync(path, 'utf8'); } catch { continue; }
      const mapBundle = readMap(path, text);
      for (const f of filesForScript(script, text, mapBundle, root)) hit.add(f);
    }
  }
  return [...hit].sort();
}
