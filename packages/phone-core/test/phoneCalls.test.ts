import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NEVER_CALLS } from '../src/ship.ts';

/*
 * IDX-1529: a control whose call the Mac's gateway always refuses is dead on arrival (`guardCall` refuses any method not in
 * `PHONE_REMOTE.methods`). Re-run failed checks (`pr.rerunFailed`) and Switch
 * account (`session.setAccount`) were. (IDX-1689: `session.setModel` is now allowed, behind its own guard; Switch account stays on the Mac.) This reads both phone apps and phone-core and fails on any call to a method the phone may not make.
 */
const REPO = join(__dirname, '../../..');
const ROOTS = ['apps/mobile/src', 'apps/phone/src', 'packages/phone-core/src'];
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

/** Calls that are refused on purpose and change nothing on screen (each with why). Keep this short. */
const KNOWN_REFUSED: Record<string, string> = {
  'host.info': 'web: asks for the Mac name; refused, so "Your Mac" stays (owner choice: add a read-only name to host.hello)',
  'review.comment': 'web: line notes, only behind the ?lineNotes=1 address flag (off; lineNotesEnabled)',
};

describe('every call the phone makes is one the Mac allows (IDX-1529)', () => {
  const calls = new Map<string, string[]>();
  for (const root of ROOTS) for (const f of files(join(REPO, root))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\.call\(\s*'([a-zA-Z.]+)'/g)) calls.set(m[1]!, [...(calls.get(m[1]!) ?? []), relative(REPO, f)]);
  }

  it('finds the calls (the scan is not empty)', () => {
    expect(calls.has('session.send')).toBe(true);
  });

  it('no phone file calls a method outside PHONE_REMOTE.methods or on the never-call list', () => {
    const allowed = new Set<string>(PHONE_REMOTE.methods);
    const bad = [...calls.entries()].filter(([m]) => (!allowed.has(m) || PHONE_NEVER_CALLS.includes(m)) && !(m in KNOWN_REFUSED)).map(([m, where]) => `${m}: ${[...new Set(where)].join(', ')}`);
    expect(bad).toEqual([]);
  });

  it('every known-refused entry is still called and still refused (the list cannot rot into a loophole)', () => {
    for (const m of Object.keys(KNOWN_REFUSED)) {
      expect(calls.has(m)).toBe(true);
      expect((PHONE_REMOTE.methods as readonly string[]).includes(m)).toBe(false);
    }
  });
});
