import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GEMINI_CLI, GROK_CLI } from '@idx/protocol/config';
import { isProbeFolder } from '../src/recall/probe-folders.js';
import { RecallIndex } from '../src/recall/recall-index.js';
import { recallHomes } from '../src/recall/sources.js';
import { geminiChat } from './fixtures/recall-corpus.js';

/**
 * IDX-1508: the app's model-list probes leave a saved session in Gemini's and Grok's stores on every run (`<data folder>/<cli>-probe`).
 * They never show in Past chats; a person's own folder with the same name does; nothing in a CLI store is written or deleted.
 */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-probe-'))); dirs.push(d); return d; };
function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string): void => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p); else out.set(p, `${createHash('sha1').update(readFileSync(p)).digest('hex')}:${statSync(p).mtimeMs}`);
    }
  };
  walk(dir);
  return out;
}
function grokChat(home: string, cwd: string, id: string, said: string): void {
  const g = join(home, '.grok', 'sessions', encodeURIComponent(cwd), id);
  mkdirSync(g, { recursive: true });
  writeFileSync(join(g, 'chat_history.jsonl'), `${JSON.stringify({ type: 'user', prompt_index: 0, content: said })}\n${JSON.stringify({ type: 'assistant', content: 'ok' })}\n`);
  writeFileSync(join(g, 'summary.json'), JSON.stringify({ generated_title: said, info: { id, cwd } }));
}

describe('IDX-1508 probe sessions stay out of Past chats', () => {
  it('a probe folder is one of the probe names inside an app data folder (it holds idx.db), never a same-named project elsewhere', () => {
    const root = scratch();
    const data = join(root, 'Application Support', 'IDX-nightly');
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'idx.db'), '');
    expect(isProbeFolder(join(data, GEMINI_CLI.probeDirName))).toBe(true);
    expect(isProbeFolder(join(data, GROK_CLI.probeDirName))).toBe(true);
    expect(isProbeFolder(join(root, 'code', GEMINI_CLI.probeDirName))).toBe(false);
    expect(isProbeFolder(join(data, 'my-app'))).toBe(false);
    expect(isProbeFolder('')).toBe(false);
  });

  it('Gemini and Grok probe sessions are not listed, searched or counted; a real chat beside them is; the stores are untouched', async () => {
    const root = scratch();
    const home = join(root, 'home');
    const data = join(root, 'data');
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'idx.db'), '');
    geminiChat(home, { id: 'g-probe', cwd: join(data, GEMINI_CLI.probeDirName), slug: 'probehash', day: -1, turns: [['probeword hello', 'hi']] });
    geminiChat(home, { id: 'g-real', cwd: '/work/real', slug: 'realhash', day: -1, turns: [['realword hello', 'hi']] });
    grokChat(home, join(data, GROK_CLI.probeDirName), 'k-probe', 'probeword grok');
    grokChat(home, '/work/real', 'k-real', 'realword grok');
    const before = snapshot(home);
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(recallHomes(home, {}));
    const listed = idx.recent({ limit: 50 }).map((h) => h.nativeId).sort();
    expect(listed).toEqual(['g-real', 'k-real']);
    expect(idx.search({ query: 'probeword' })).toEqual([]);
    expect(idx.search({ query: 'realword' }).length).toBe(2);
    expect(idx.folders({}).map((f) => f.folder)).toEqual(['/work/real']);
    await idx.pass(recallHomes(home, {})); // a second pass reads nothing back in
    expect(idx.recent({ limit: 50 }).length).toBe(2);
    expect(snapshot(home)).toEqual(before);
    idx.close();
  });
});
