import { mkdtempSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendedRows, seenPrompt } from '../src/sessions.js';

describe('ticket 1915: the lines a turn added to a transcript', () => {
  it('reads only those, by the id IDX stores each under; a cut line or a compaction means read it all', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-rows-'));
    const file = join(dir, 't.jsonl');
    writeFileSync(file, 'not read\n');
    const add = async (rows: unknown[]) => {
      const from = statSync(file).size;
      appendFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
      return appendedRows(file, from, statSync(file).size);
    };
    expect(await add([
      { type: 'user', uuid: 'u1', message: { content: 'go' } },
      { type: 'assistant', uuid: 'a1', message: { id: 'msg_1', content: [] } },
      { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } },
      { type: 'assistant', uuid: 's1', isSidechain: true, message: { id: 'msg_s' } },
      { type: 'summary' },
    ])).toEqual([{ uuid: 'u1', key: 'u1' }, { uuid: 'a1', key: 'msg_1' }, { uuid: 'u2', key: 'tool:x' }]);
    expect(await add([{ type: 'system', subtype: 'compact_boundary' }])).toBeNull();
    expect(await appendedRows(file, 0, statSync(file).size - 1)).toBeNull();
    rmSync(dir, { recursive: true });
  });
});

describe('ticket 1915: the prompts a transcript shows were taken', () => {
  it('reads a user row by its uuid and a folded queued message by the uuid it was sent with', () => {
    expect(seenPrompt({ type: 'user', uuid: 'u1', timestamp: '1970-01-01T00:00:01Z', message: { content: 'go' } })).toEqual({ id: 'u1', text: 'go', ts: 1000 });
    expect(seenPrompt({ type: 'attachment', uuid: 'r', attachment: { type: 'queued_command', commandMode: 'prompt', source_uuid: 'm1', prompt: [{ type: 'text', text: 'yes' }] } })).toEqual({ id: 'm1', text: 'yes', ts: 0 });
    expect(seenPrompt({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', source_uuid: 'm2', prompt: 'done' } })).toBeUndefined();
  });
});
