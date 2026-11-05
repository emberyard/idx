import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listKimi, parseKimi, type StoreHomes } from '../src/outside/stores.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** The layout and line shapes are the real ones of kimi 0.20.1 (session_index.jsonl, state.json, agents/main/wire.jsonl). */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-kimi-recall-')));
  dirs.push(root);
  const kimiHome = join(root, '.kimi-code');
  const project = join(root, 'proj');
  mkdirSync(project);
  const sessionDir = join(kimiHome, 'sessions', 'wd_proj_abc123', 'session_one');
  mkdirSync(join(sessionDir, 'agents', 'main'), { recursive: true });
  writeFileSync(join(kimiHome, 'session_index.jsonl'), [
    JSON.stringify({ sessionId: 'session_one', sessionDir, workDir: project }),
    JSON.stringify({ sessionId: 'session_other', sessionDir: join(kimiHome, 'sessions', 'wd_x_1', 'session_other'), workDir: join(root, 'elsewhere') }),
    'not json',
  ].join('\n') + '\n');
  writeFileSync(join(sessionDir, 'state.json'), JSON.stringify({ createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:05:00.000Z', title: 'Fix the build\u{E0041}\u{E0042}', lastPrompt: 'fix it' }));
  const line = (o: unknown) => JSON.stringify(o);
  writeFileSync(join(sessionDir, 'agents', 'main', 'wire.jsonl'), [
    line({ type: 'metadata', protocol_version: '1.4' }),
    line({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: 'fix the build' }] }, time: 1 }),
    line({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nauto mode</system-reminder>' }] }, time: 2 }),
    line({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'think', think: 'hmm' } }, time: 3 }),
    line({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: 'Done. ' } }, time: 4 }),
    line({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 2, part: { type: 'text', text: 'All green.' } }, time: 5 }),
    line({ type: 'usage.record', usage: {}, time: 6 }),
  ].join('\n') + '\n');
  const homes: StoreHomes = { home: root, grokHome: join(root, '.grok'), cursorHome: join(root, '.cursor'), kimiHome, opencodeHome: join(root, '.opencode-data'), geminiHome: root };
  return { homes, project, wire: join(sessionDir, 'agents', 'main', 'wire.jsonl') };
}

describe('Kimi chats started elsewhere (read-only)', () => {
  it('lists only the chats of this folder, with the CLI title (invisible tag characters removed)', async () => {
    const f = fixture();
    const rows = await listKimi(f.homes, f.project);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cli: 'kimi', nativeId: 'session_one', title: 'Fix the build', firstPrompt: 'fix it', readable: true, countUnit: 'messages' });
    expect(rows[0]!.createdAt).toBe(Date.parse('2026-11-01T10:00:00.000Z'));
  });
  it('lists nothing when Kimi has no index', async () => {
    const f = fixture();
    expect(await listKimi({ ...f.homes, kimiHome: join(f.homes.home, 'nope') }, f.project)).toEqual([]);
  });
  it('reads the prompts and the answers, not the system reminders or the thinking', async () => {
    const f = fixture();
    const { messages } = await parseKimi(f.wire);
    expect(messages.map((m) => [m.role, m.parts.map((p) => (p.type === 'text' ? p.text : ''))])).toEqual([['user', ['fix the build']], ['assistant', ['Done. All green.']]]);
  });
});
