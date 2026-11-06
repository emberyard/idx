// IDX-1030: a fixed pause and then a single look is how live checks lie under load.
// Playwright retries the assertion. This scanner is the ratchet: the count of
// "await sleep(...)" directly before "check(" may fall, and must not rise.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Lines where a sleep is the last statement before check(, ignoring blanks and comments. */
export function sleepBeforeCheck(source) {
  const lines = source.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*check\(/.test(lines[i])) continue;
    let j = i - 1;
    while (j >= 0 && (/^\s*$/.test(lines[j]) || /^\s*\/\//.test(lines[j]))) j--;
    if (j >= 0 && /await sleep\(/.test(lines[j])) hits.push({ line: i + 1, sleepLine: j + 1, text: lines[j].trim() });
  }
  return hits;
}

export function scanLiveDir(dir) {
  const files = readdirSync(dir).filter((n) => n.endsWith('.mjs') && n !== 'sleep-check.mjs' && !n.endsWith('.test.mjs'));
  const rows = [];
  for (const name of files) {
    const hits = sleepBeforeCheck(readFileSync(join(dir, name), 'utf8'));
    if (hits.length) rows.push({ name, hits });
  }
  rows.sort((a, b) => b.hits.length - a.hits.length || a.name.localeCompare(b.name));
  return rows;
}

function inLineComment(source, index) {
  const lineStart = source.lastIndexOf('\n', index - 1) + 1;
  const before = source.slice(lineStart, index);
  let q = null;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '/' && before[i + 1] === '/') return true;
  }
  return false;
}

function skipSpace(source, i) {
  while (i < source.length) {
    if (source[i] === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i++; continue; }
    if (source[i] === '/' && source[i + 1] === '*') { i += 2; while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++; i += 2; continue; }
    if (source[i] === ' ' || source[i] === '\n' || source[i] === '\r' || source[i] === '\t') { i++; continue; }
    break;
  }
  return i;
}

function skipString(source, i) {
  const q = source[i];
  i++;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (q === '`' && source[i] === '$' && source[i + 1] === '{') {
      i = skipExpr(source, i + 2, '}');
      continue;
    }
    if (source[i] === q) return i + 1;
    i++;
  }
  return i;
}

/** Advance past one expression. Stops on a comma or closer at depth 0. */
function skipExpr(source, i, end) {
  let depth = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
    if (c === '(' || c === '[' || c === '{') { depth++; i++; continue; }
    if (c === ')' || c === ']' || c === '}') {
      if (depth === 0 && c === end) return i;
      if (depth === 0) return i;
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && (c === ',' || c === end)) return i;
    i++;
  }
  return i;
}

/**
 * A check whose second argument is the literal `true`.
 * `check(name, ready)` is fine. `check(name, true)` records a pass that cannot fail.
 * `has(path, true)` is a different function and is not a hit.
 */
export function bareTrueChecks(source) {
  const hits = [];
  const re = /\bcheck\s*\(/g;
  let m;
  while ((m = re.exec(source))) {
    if (inLineComment(source, m.index)) continue;
    let i = skipSpace(source, m.index + m[0].length);
    i = skipExpr(source, i);
    if (source[i] !== ',') continue;
    i = skipSpace(source, i + 1);
    if (!source.startsWith('true', i)) continue;
    const after = skipSpace(source, i + 4);
    if (source[i + 4] && /[A-Za-z0-9_$]/.test(source[i + 4])) continue;
    if (source[after] !== ',' && source[after] !== ')') continue;
    const line = source.slice(0, m.index).split('\n').length;
    hits.push({ line, text: source.split('\n')[line - 1].trim() });
  }
  return hits;
}

/** A sleep inside the arguments of check(. The comma operator hides it from the line-before scan. */
export function sleepInsideCheck(source) {
  const hits = [];
  const re = /\bcheck\s*\(/g;
  let m;
  while ((m = re.exec(source))) {
    if (inLineComment(source, m.index)) continue;
    const open = m.index + m[0].length - 1;
    let i = open + 1;
    let depth = 1;
    while (i < source.length && depth > 0) {
      const c = source[i];
      if (c === '"' || c === "'" || c === '`') { i = skipString(source, i); continue; }
      if (c === '/' && !/[\s\d]/.test(source[i + 1] ?? ' ') && /[\s([{:;,=!&|?]/.test(source[i - 1] ?? '(')) {
        i++;
        while (i < source.length && source[i] !== '\n') {
          if (source[i] === '\\') { i += 2; continue; }
          if (source[i] === '/') { i++; break; }
          i++;
        }
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') depth--;
      i++;
    }
    const body = source.slice(open, i);
    if (!/await sleep\(/.test(body)) continue;
    const line = source.slice(0, m.index).split('\n').length;
    hits.push({ line, text: source.split('\n')[line - 1].trim() });
  }
  return hits;
}

export function scanBareTrue(dir) {
  const files = readdirSync(dir).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs') && n !== 'sleep-check.mjs');
  const rows = [];
  for (const name of files) {
    const hits = bareTrueChecks(readFileSync(join(dir, name), 'utf8'));
    if (hits.length) rows.push({ name, hits });
  }
  rows.sort((a, b) => b.hits.length - a.hits.length || a.name.localeCompare(b.name));
  return rows;
}

export function scanSleepInsideCheck(dir) {
  const files = readdirSync(dir).filter((n) => n.endsWith('.mjs') && !n.endsWith('.test.mjs') && n !== 'sleep-check.mjs');
  const rows = [];
  for (const name of files) {
    const hits = sleepInsideCheck(readFileSync(join(dir, name), 'utf8'));
    if (hits.length) rows.push({ name, hits });
  }
  rows.sort((a, b) => b.hits.length - a.hits.length || a.name.localeCompare(b.name));
  return rows;
}
