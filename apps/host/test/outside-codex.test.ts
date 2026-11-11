import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listCodex, parseCodex, type StoreHomes } from '../src/outside/stores.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** IDX-1167: Codex rollouts are listed for their folder (session_meta.cwd) and read as text. Shape: recall/sources.ts and rollout/src/recorder.rs of rust-v0.167.1. */
describe('Codex chats started elsewhere', () => {
  it('lists a project\'s rollouts (not another folder\'s, not a one-shot `codex exec` run) and reads the prompts and replies', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-codex-store-'));
    dirs.push(root);
    const project = join(root, 'proj');
    mkdirSync(project);
    const home = join(root, 'codex-home');
    const day = join(home, 'sessions', '2026', '11', '10');
    mkdirSync(day, { recursive: true });
    const id = '0198d6a1-1111-7222-8333-444455556666';
    const line = (o: unknown) => JSON.stringify(o);
    const file = join(day, `rollout-2026-11-10T09-00-00-${id}.jsonl`);
    writeFileSync(file, [
      line({ timestamp: '2026-11-10T09:00:00.000Z', type: 'session_meta', payload: { id, cwd: project, timestamp: '2026-11-10T09:00:00.000Z', originator: 'codex_cli_rs', source: 'cli' } }),
      line({ timestamp: '2026-11-10T09:00:01.000Z', type: 'event_msg', payload: { type: 'user_message', message: '<environment_context>noise</environment_context>' } }),
      line({ timestamp: '2026-11-10T09:00:02.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'fix the build' } }),
      line({ timestamp: '2026-11-10T09:00:03.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Fixed it.' }] } }),
      'not json at all',
    ].join('\n'));
    writeFileSync(join(day, 'rollout-2026-11-10T10-00-00-aaaa.jsonl'), line({ type: 'session_meta', payload: { id: 'other', cwd: join(root, 'else') } }));
    writeFileSync(join(day, 'rollout-2026-11-10T11-00-00-bbbb.jsonl'), line({ type: 'session_meta', payload: { id: 'exec-run', cwd: project, originator: 'codex_exec', source: 'exec' } }));
    const homes = { home: root, codexHome: home } as StoreHomes;
    const found = await listCodex(homes, project);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ cli: 'codex', nativeId: id, firstPrompt: 'fix the build', countUnit: 'messages', readable: true, file });
    const parsed = await parseCodex(file);
    expect(parsed.messages.map((m) => [m.role, (m.parts[0] as { text: string }).text])).toEqual([['user', 'fix the build'], ['assistant', 'Fixed it.']]);
  });

  it('no Codex home lists nothing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-codex-store-'));
    dirs.push(root);
    expect(await listCodex({ home: root } as StoreHomes, root)).toEqual([]);
  });
});
