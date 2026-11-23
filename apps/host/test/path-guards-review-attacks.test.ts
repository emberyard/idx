import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listPhoneFolders } from '../src/phone/folders.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { Idempotency } from '../src/cli-bridge/guard.js';

// IDX-1366 review round: the reviewer's host attack tests for PR #1322 (P-5, P-9 cap, P-10), adopted with findings as assertions.

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-rev-${p}-`))); dirs.push(d); return d; };

describe('phone folders', () => {
  it('which links are offered', () => {
    const home = tmp('home'); const vol = tmp('vol');
    const code = join(home, 'code'); mkdirSync(code);
    mkdirSync(join(code, 'p1')); mkdirSync(join(code, 'p2'));
    mkdirSync(join(vol, 'extproj'));
    symlinkSync(join(vol, 'extproj'), join(code, 'ext'));     // external drive project
    symlinkSync('/', join(code, 'root'));
    symlinkSync(home, join(code, 'homelink'));
    symlinkSync(join(code, 'p2'), join(code, 'p2alias'));      // inside parent
    mkdirSync(join(home, 'Library'));
    symlinkSync(join(home, 'Library'), join(code, 'lib'));
    const names = listPhoneFolders([join(code, 'p1')], home, []).map((f) => f.name).sort(); // temp is under /private: roots without it
    expect(names).toEqual(['ext', 'p2', 'p2alias']); // P-5: the external-drive project is offered; /, home and ~/Library are not
    // also: parent that is itself a link (~/work -> /Volumes/..)
    symlinkSync(vol, join(home, 'work'));
    mkdirSync(join(vol, 'w1'));
    const names2 = listPhoneFolders([join(home, 'work', 'w1')], home, []).map((f) => f.name).sort();
    expect(names2).toEqual(['extproj']);
  });
});

describe('pairing', () => {
  it('counts multibyte guesses, locks, and a right code is refused while locked', () => {
    let t = 1_000;
    const pc = new PairingCodes(() => t);
    const { code } = pc.issue();
    const results: string[] = [];
    for (let i = 0; i < 30; i++) results.push(pc.consume('é'.repeat(code.length), '1.2.3.4'));
    expect([...new Set(results)]).toEqual(['wrong', 'limited']);
    expect(pc.consume(code, '1.2.3.4')).toBe('limited');
    expect(pc.consume(code, '5.6.7.8')).toBe('ok'); // P-10: per-address limit by design; the total cap still applies
    expect(results).not.toContain('ok');
    t += 1;
  });
});

describe('idempotency', () => {
  it('running calls survive the cap; nothing is refused', async () => {
    let t = 0;
    const once = new Idempotency<number>(() => t, 1000, 2);
    const hang: Array<(v: number) => void> = [];
    const mk = () => new Promise<number>((r) => hang.push(r));
    let runs = 0;
    const call = (k: string) => once.run(k, () => { runs++; return mk(); });
    call('a'); call('b'); call('c'); call('d');
    const again = call('a');
    expect(runs).toBe(4);
    expect(again.replayed).toBe(true);
    hang.forEach((r, i) => r(i));
    await new Promise((r) => setTimeout(r, 0));
    t = 5000;
    const late = call('a');
    expect(late.replayed).toBe(false); // finished long ago: the window has passed
  });
});
