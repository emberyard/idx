import { mkdtempSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendedRows } from '../src/sessions.js';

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
