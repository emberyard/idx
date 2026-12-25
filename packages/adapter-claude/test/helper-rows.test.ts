import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readHelperRows, type HelperSeen } from '../src/helper-rows.js';

const home = mkdtempSync(join(tmpdir(), 'helper-rows-'));
afterAll(() => { delete process.env.CLAUDE_CONFIG_DIR; rmSync(home, { recursive: true, force: true }); });

describe('ticket 1998: helper files are read once, from where they were left', () => {
  const sid = '11111111-1111-4111-8111-000000000001';
  const project = join(home, 'projects', 'p');
  const sub = join(project, sid, 'subagents');
  const flow = join(sub, 'workflows', 'wf_1');
  const line = (uuid: string): string => `${JSON.stringify({ type: 'assistant', uuid, message: { id: uuid, content: [] } })}\n`;
  const read = async (seen: HelperSeen) => {
    process.env.CLAUDE_CONFIG_DIR = home;
    const r = await readHelperRows(sid, { seen, max: 10 });
    r.stored();
    return r.rows.map((x) => [x.uuid, x.parent_tool_use_id]);
  };

  it('gives only what was added, under its Agent call, and nothing for a workflow agent', async () => {
    mkdirSync(flow, { recursive: true });
    writeFileSync(join(project, `${sid}.jsonl`), '{}\n');
    writeFileSync(join(sub, 'agent-a.meta.json'), JSON.stringify({ toolUseId: 'call-a' }));
    writeFileSync(join(sub, 'agent-a.jsonl'), line('1'));
    writeFileSync(join(flow, 'agent-w.meta.json'), '{}');
    writeFileSync(join(flow, 'agent-w.jsonl'), line('w'));
    const seen: HelperSeen = new Map();
    expect(await read(seen)).toEqual([['1', 'call-a']]);
    expect(await read(seen)).toEqual([]);
    appendFileSync(join(sub, 'agent-a.jsonl'), `${line('2')}{"type":"assist`);
    expect(await read(seen)).toEqual([['2', 'call-a']]);
    appendFileSync(join(sub, 'agent-a.jsonl'), 'ant","uuid":"3"}\n');
    expect(await read(seen)).toEqual([['3', 'call-a']]);
  });

  it('reads again what was never stored', async () => {
    process.env.CLAUDE_CONFIG_DIR = home;
    const seen: HelperSeen = new Map();
    const a = await readHelperRows(sid, { seen, max: 10 });
    const b = await readHelperRows(sid, { seen, max: 10 });
    expect(b.rows.length).toBe(a.rows.length);
    expect(a.rows.length).toBe(3);
  });
});
