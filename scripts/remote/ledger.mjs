// IDX-868: the run ledger. One JSON line per event, appended, never rewritten: a `run` line when a run ends (gate, only, box,
// snapshot) and a `notice` line for budget notices. The report and the expected-duration estimates read it back.
// Nothing secret goes in: the writer refuses a line that contains a Daytona key shape.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { KEY_SHAPE } from './lib.mjs';

export function appendLedger(path, entry, secrets = []) {
  const line = JSON.stringify({ v: 1, at: new Date().toISOString(), ...entry });
  if (KEY_SHAPE.test(line) || secrets.some((s) => s && s.length >= 8 && line.includes(s))) {
    throw new Error('ledger: refusing to write a line that contains a secret');
  }
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${line}\n`);
}

export function readLedger(path) {
  if (!existsSync(path)) return [];
  const out = [];
  for (const l of readFileSync(path, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { /* a torn last line from a killed run is skipped, not fatal */ }
  }
  return out;
}
