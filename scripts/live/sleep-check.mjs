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
  const files = readdirSync(dir).filter((n) => n.endsWith('.mjs') && n !== 'sleep-check.mjs' && n !== 'lib-until.test.mjs');
  const rows = [];
  for (const name of files) {
    const hits = sleepBeforeCheck(readFileSync(join(dir, name), 'utf8'));
    if (hits.length) rows.push({ name, hits });
  }
  rows.sort((a, b) => b.hits.length - a.hits.length || a.name.localeCompare(b.name));
  return rows;
}
