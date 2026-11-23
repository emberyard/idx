import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { listPhoneFolders } from '../src/phone/folders.js';
import { PairingCodes } from '../src/phone/pairing.js';

// IDX-1366 (ports #1030).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-${p}-`))); dirs.push(d); return d; };

describe('IDX-1366 pairing code compare', () => {
  it('a wrong code with a multibyte character does not throw and counts as a failed try', () => {
    const p = new PairingCodes(() => 1000);
    const { code } = p.issue();
    const wrong = `${code.slice(0, -1)}é`; // same length in characters, one byte longer
    expect(() => p.consume(wrong, 'a')).not.toThrow();
    for (let i = 1; i < PHONE_REMOTE.pairing.failuresPerAddress; i++) expect(p.consume(`${'é'.repeat(code.length)}`, 'a')).toBe('wrong');
    expect(p.consume(code, 'a')).toBe('limited'); // every multibyte try was counted
  });
  it('NUL, emoji, empty and very long codes are wrong, never a throw; the right code still works', () => {
    const p = new PairingCodes(() => 1000);
    const { code } = p.issue();
    for (const bad of ['', '\0'.repeat(code.length), '😀'.repeat(4), 'A'.repeat(100_000)]) expect(p.consume(bad, `x${bad.length}`)).toBe('wrong');
    expect(p.consume(code.toLowerCase(), 'b')).toBe('ok');
  });
});

describe('IDX-1366 phone folder list', () => {
  it('offers real folders and a link that stays beside them; never a link that leads out of the parent', () => {
    const home = tmp('phone-home');
    const code = join(home, 'code');
    mkdirSync(join(code, 'app'), { recursive: true });
    mkdirSync(join(code, 'other'));
    mkdirSync(join(code, 'real-v2'));
    symlinkSync(join(code, 'real-v2'), join(code, 'alias'));
    symlinkSync(join(home, 'Library'), join(code, 'lib-link'));
    mkdirSync(join(home, 'Library'));
    symlinkSync('/', join(code, 'root-link'));
    symlinkSync(home, join(code, 'home-link'));
    const vol = tmp('phone-vol');
    mkdirSync(join(vol, 'extproj'));
    symlinkSync(join(vol, 'extproj'), join(code, 'ext')); // a project on an external drive: offered (review P-5)
    mkdirSync(join(home, '.ssh'));
    symlinkSync(join(home, '.ssh'), join(code, 'ssh-link'));
    symlinkSync(code, join(code, 'self-link'));
    // The temp folder lives under /private, a system root; the test passes the system roots without it.
    const names = listPhoneFolders([join(code, 'app')], home, []).map((f) => f.name).sort();
    expect(names).toEqual(['alias', 'ext', 'other', 'real-v2']);
    expect(listPhoneFolders([join(code, 'app')], home).map((f) => f.name)).not.toContain('ext'); // real roots: a /private target is refused
  });
  it('a parent that is itself a link still lists its folders', () => {
    const home = tmp('phone-home2');
    const vol = tmp('phone-vol2');
    mkdirSync(join(vol, 'w1'));
    mkdirSync(join(vol, 'w2'));
    symlinkSync(vol, join(home, 'work'));
    expect(listPhoneFolders([join(home, 'work', 'w1')], home, []).map((f) => f.name)).toEqual(['w2']);
  });
});
