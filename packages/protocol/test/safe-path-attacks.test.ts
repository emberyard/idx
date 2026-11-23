import { linkSync, mkdirSync, mkdtempSync, readFileSync, existsSync, realpathSync, rmSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentPathInside, isSafeId, isSafeSegment, joinInside } from '../src/safe-path.js';

// IDX-1366 review round: the reviewer's attack tests for PR #1322 (P-1 .. P-7), adopted with their findings as assertions.

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-rev-${p}-`))); dirs.push(d); return d; };
// the driver's real write (acp-driver.ts:64)
const defaultWrite = async (path: string, content: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content, 'utf8'); };

describe('attack agentPathInside', () => {
  it('A1 link/.. : check is lexical, write is OS-resolved', async () => {
    const root = tmp('root'); const out = tmp('out');
    mkdirSync(join(out, 'sub'));
    symlinkSync(join(out, 'sub'), join(root, 'l'));
    const p = `${root}/l/../evil.txt`; // OS: out/evil.txt ; lexical: root/evil.txt
    const verdict = agentPathInside([root], p);
    expect(verdict).toBeNull(); // P-1: not normalised, refused
    if (verdict !== null) await defaultWrite(p, 'pwn');
    expect(existsSync(join(out, 'evil.txt'))).toBe(false);
  });
  it('A1b link/.. with a missing middle folder (mkdir -p)', async () => {
    const root = tmp('root'); const out = tmp('out');
    mkdirSync(join(out, 'sub'));
    symlinkSync(join(out, 'sub'), join(root, 'l'));
    const p = `${root}/l/../newdir/evil.txt`;
    const verdict = agentPathInside([root], p);
    expect(verdict).toBeNull();
    if (verdict !== null) await defaultWrite(p, 'pwn');
    expect(existsSync(join(out, 'newdir', 'evil.txt'))).toBe(false);
  });
  it('P-1 a missing middle folder cannot escape: the deepest existing folder decides', () => {
    const root = tmp('root'); const out = tmp('out');
    symlinkSync(out, join(root, 'l'));
    expect(agentPathInside([root], join(root, 'l', 'missing', 'deeper', 'x.txt'))).toBeNull();
    expect(agentPathInside([root], join(root, 'missing', 'deeper', 'x.txt'))).toBe(join(root, 'missing', 'deeper', 'x.txt'));
    expect(agentPathInside([root], `${root}//x`)).toBeNull();
    expect(agentPathInside([root], `${root}/missing/../x`)).toBeNull();
  });
  it('A2 plain .., abs out, link out, chain, dangling, NUL, ~, relative, backslash', () => {
    const root = tmp('root'); const out = tmp('out');
    symlinkSync(out, join(root, 'o1'));
    symlinkSync(join(root, 'o1'), join(root, 'o2')); // chain
    symlinkSync(join(out, 'missing.txt'), join(root, 'dang'));
    symlinkSync(join(out, 'missingdir'), join(root, 'dangdir'));
    expect(agentPathInside([root], join(root, '..', 'x'))).toBeNull();
    expect(agentPathInside([root], join(out, 'x'))).toBeNull();
    expect(agentPathInside([root], join(root, 'o1', 'x'))).toBeNull();
    expect(agentPathInside([root], join(root, 'o2', 'x'))).toBeNull();
    expect(agentPathInside([root], join(root, 'o2', 'new', 'x'))).toBeNull();
    expect(agentPathInside([root], join(root, 'dang'))).toBeNull();
    expect(agentPathInside([root], join(root, 'dangdir', 'x'))).toBeNull();
    expect(agentPathInside([root], `${root}/a\0b`)).toBeNull();
    expect(agentPathInside([root], '~/x')).toBeNull();
    expect(agentPathInside([root], 'x')).toBeNull();
    expect(agentPathInside([root], root)).toBeNull(); // the root itself
    expect(agentPathInside([root], `${root}/a\\..\\..\\x`)).not.toBeNull(); // posix: one odd file name inside
  });
  it('A3 dangling link created later then followed: refused at check time', () => {
    const root = tmp('root'); const out = tmp('out');
    symlinkSync(join(out, 'later.txt'), join(root, 'later'));
    expect(agentPathInside([root], join(root, 'later'))).toBeNull();
    writeFileSync(join(out, 'later.txt'), 'x'); // target now exists -> realpath -> outside
    expect(agentPathInside([root], join(root, 'later'))).toBeNull();
  });
  it('A4 TOCTOU: check passes, then a folder is swapped for a link before the write', async () => {
    const root = tmp('root'); const out = tmp('out');
    mkdirSync(join(root, 'd'));
    const p = join(root, 'd', 'f.txt');
    expect(agentPathInside([root], p)).not.toBeNull();
    rmSync(join(root, 'd'), { recursive: true }); symlinkSync(out, join(root, 'd'));
    await defaultWrite(p, 'x');
    // P-2 (note, not fixed): a swap between check and write is followed. Needs the agent's own shell, which can write anywhere already.
    expect(existsSync(join(out, 'f.txt'))).toBe(true);
  });
  it('A5 legit: in project, subfolder, new nested, in-project link, file link to inside, root is a link, case, NFD', () => {
    const real = tmp('vol'); const home = tmp('home');
    symlinkSync(real, join(home, 'code')); // ~/code -> /Volumes/...
    const root = join(home, 'code');
    mkdirSync(join(real, 'pkg', 'a'), { recursive: true });
    writeFileSync(join(real, 'AGENTS.md'), 'x');
    symlinkSync(join(real, 'AGENTS.md'), join(real, 'CLAUDE.md'));
    symlinkSync(join(real, 'pkg'), join(real, 'pkglink'));
    for (const p of ['f.txt', 'pkg/a/f.txt', 'pkg/new/deeper/f.txt', 'pkglink/a/f.txt', 'pkglink/new/f.txt', 'CLAUDE.md', '.git/config']) {
      expect(agentPathInside([root], join(root, p)), p).not.toBeNull();
      expect(agentPathInside([real], join(root, p)), `real root ${p}`).not.toBeNull();
      expect(agentPathInside([root], join(real, p)), `link root, real path ${p}`).not.toBeNull();
    }
    // APFS is case-insensitive by default: a differently-cased path names the same file
    mkdirSync(join(real, 'Proj'));
    // P-7 (note): a case variant of the root is refused; it only blocks, it opens nothing.
    expect(agentPathInside([join(real, 'Proj')], join(real, 'proj', 'new.txt'))).toBeNull();
    const nfc = 'café'; const nfd = 'café';
    mkdirSync(join(real, nfc));
    void agentPathInside([join(real, nfc)], join(real, nfd, 'new.txt')); // P-7: NFC vs NFD may be refused; never an escape
  });
  it('A6 case-variant escape: can a differently-cased path get IN that should be OUT? (root /x/Proj, sibling /x/proj-other)', () => {
    const base = tmp('case');
    mkdirSync(join(base, 'Proj'));
    // on case-insensitive APFS, Proj and PROJ are the same dir; nothing outside can be reached by case alone
    expect(agentPathInside([join(base, 'Proj')], join(base, 'PROJ', '..', 'other.txt'))).toBeNull();
  });
  it('A7 hard link to an outside file: allowed (path check cannot see it)', () => {
    const root = tmp('root'); const out = tmp('out');
    writeFileSync(join(out, 'secret'), 's');
    linkSync(join(out, 'secret'), join(root, 'h'));
    expect(agentPathInside([root], join(root, 'h'))).not.toBeNull(); // P-3 (note): a path check cannot see hard links
  });
  it('A8 very long names and trailing dots/spaces', () => {
    const root = tmp('root');
    expect(agentPathInside([root], join(root, 'a'.repeat(300)))).not.toBeNull(); // write would fail ENAMETOOLONG; harmless
    expect(agentPathInside([root], join(root, 'f. '))).not.toBeNull();
    expect(agentPathInside([root], `${root}/./x`)).toBeNull(); // P-1: only normalised paths (Gemini sends normalised ones)
  });
  it('A9 missing root (chat folder deleted) and tmp root', () => {
    const home = tmp('home');
    const scratch = join(home, '.gemini', 'tmp');
    expect(agentPathInside([join(home, 'gone'), scratch], join(scratch, 'slug', 'plans', 'p.md'))).not.toBeNull();
    mkdirSync(join(scratch, 'other-project', 'chats'), { recursive: true });
    // P-6 (note): the scratch root is all of ~/.gemini/tmp; Gemini 0.70 never routes those writes through ACP.
    expect(agentPathInside([join(home, 'proj'), scratch], join(scratch, 'other-project', 'chats', 'session-x.json'))).not.toBeNull();
  });
});

describe('ids and segments', () => {
  it('real-world ids pass, hostile ones fail', () => {
    const ok = [
      '3f2b8c1e-9a4d-4c2e-8f6b-1d2e3f4a5b6c', // uuid (gemini sessionId, kimi, claude)
      'session-2026-11-20T10-15-ab12cd34', // gemini chat file stem
      '01JD8ZK7Q4V2X9M3N5P6R7S8T9', // ulid
      'a'.repeat(200),
    ];
    for (const id of ok) expect(isSafeId(id), id).toBe(true);
    const bad = ['..', '.', '../x', '/etc/passwd', 'a/b', 'a\\b', 'a\0b', '', '-rf', '.hidden', 'a'.repeat(201), 'x y', 'café'];
    for (const id of bad) expect(isSafeId(id), JSON.stringify(id.slice(0, 20))).toBe(false);
    for (const s of ['..', '.', 'a/b', 'a\\b', 'a\0', '', 'x'.repeat(256)]) expect(isSafeSegment(s), s).toBe(false);
    expect(isSafeSegment('...')).toBe(true);
    expect(joinInside('/r', '..', 'x')).toBeNull();
    expect(joinInside('/r', 'a', '..', '..', 'x')).toBeNull();
    expect(joinInside('/r', '/etc')).toBeNull();
    expect(joinInside('/r', '')).toBeNull();
  });
});
void readFileSync; void unlinkSync;
