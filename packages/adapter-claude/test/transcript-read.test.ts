/** Ticket 1983: the large-transcript reader gives the same rows, ids and order as the Agent SDK's own reader, on every shape of transcript. */
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadClaudeHistory, transcriptMark } from '../src/sessions.js';
import { findTranscript, readInWorker, readTail } from '../src/transcript-read.js';
import { realSessionFns, scopedSessionFns, type SessionStoreFns } from '../src/transport.js';

const home = mkdtempSync(join(tmpdir(), 'tr-test-'));
const cwd = realpathSync(home);
const folder = join(home, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
mkdirSync(folder, { recursive: true });
afterAll(() => rmSync(home, { recursive: true, force: true }));

const long = (tag: string, n = 9000): string => `${tag} ${'lorem ipsum ünïcode "quoted" \\ \n'.repeat(n / 30)}${tag} end`;
let seq = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
type Row = Record<string, unknown> & { uuid: string };

function chat(sid: string) {
  const rows: Array<Record<string, unknown>> = [];
  let parent: string | null = null;
  const push = (r: Record<string, unknown>, chain = true): Row => {
    const row = { parentUuid: parent, isSidechain: false, sessionId: sid, cwd, uuid: uuid(), timestamp: new Date(1_700_000_000_000 + rows.length * 1000).toISOString(), ...r } as Row;
    rows.push(row);
    if (chain) parent = row.uuid;
    return row;
  };
  const user = (content: unknown, more: Record<string, unknown> = {}): Row => push({ type: 'user', message: { role: 'user', content }, ...more });
  const assistant = (id: string, content: unknown[], more: Record<string, unknown> = {}): Row => push({ type: 'assistant', message: { id, role: 'assistant', model: 'm', content }, ...more });
  const turn = (i: number): Row => {
    user(i % 3 === 0 ? long(`prompt ${i}`) : `prompt ${i}`);
    assistant(`msg_${sid}_${i}`, [{ type: 'thinking', thinking: long('think'), signature: 'x'.repeat(3000) }]);
    assistant(`msg_${sid}_${i}`, [{ type: 'tool_use', id: `tu_${i}`, name: i % 4 === 0 ? 'Task' : 'Bash', input: { command: long('cmd', 1500) } }]);
    user([{ type: 'tool_result', tool_use_id: `tu_${i}`, content: [{ type: 'text', text: long(`out ${i}`) }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD'.repeat(2000) } }] }], { toolUseResult: { stdout: long('same') } });
    return assistant(`msg_${sid}_${i}b`, [{ type: 'text', text: long(`answer ${i}`, i % 2 ? 300 : 5000) }]);
  };
  const boundary = (preserve: number): void => {
    const kept = rows.filter((r) => r.type === 'user' || r.type === 'assistant').slice(-preserve).map((r) => r.uuid as string);
    const before = parent;
    const summaryId = uuid();
    parent = null;
    push({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', logicalParentUuid: before,
      compactMetadata: { trigger: 'auto', preTokens: 1, ...(preserve ? { preservedMessages: { anchorUuid: summaryId, uuids: kept, allUuids: kept } } : {}) } });
    push({ type: 'user', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: long('summary') }, uuid: summaryId });
  };
  return { rows, push, user, assistant, turn, boundary, at: () => parent, rewind: (to: string) => { parent = to; } };
}
type Chat = ReturnType<typeof chat>;

const SHAPES: Record<string, (c: Chat) => void> = {
  straight: (c) => { for (let i = 0; i < 6; i++) c.turn(i); },
  compacted: (c) => { c.turn(0); c.turn(1); c.boundary(0); c.turn(2); },
  preserved: (c) => { c.turn(0); c.turn(1); c.boundary(3); c.turn(2); },
  twice: (c) => { c.turn(0); c.boundary(0); c.turn(1); c.boundary(2); c.turn(2); },
  rewound: (c) => { c.turn(0); const back = c.turn(1).uuid; c.turn(2); c.turn(3); c.rewind(back); c.turn(4); },
  asides: (c) => {
    c.turn(0);
    const at = c.at()!;
    c.push({ type: 'user', isSidechain: true, parent_tool_use_id: 'x', message: { role: 'user', content: long('sub') } }, false);
    c.push({ type: 'user', isMeta: true, message: { role: 'user', content: long('meta') } });
    c.user('<command-name>/model</command-name>\n<command-args>x</command-args>');
    c.user(`<local-command-stdout>${long('stdout')}</local-command-stdout>`);
    c.push({ type: 'system', subtype: 'informational', content: long('note') });
    c.push({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', source_uuid: uuid(), prompt: long('queued') } });
    c.turn(1);
    c.rows.push({ type: 'custom-title', sessionId: c.rows[0]!.sessionId as string, customTitle: 't' });
    c.rows.push({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', commandUuid: at });
  },
  parallel: (c) => {
    c.user('go');
    const a = c.assistant('msg_p', [{ type: 'tool_use', id: 'a', name: 'Bash', input: {} }]);
    const b = c.assistant('msg_p', [{ type: 'tool_use', id: 'b', name: 'Bash', input: {} }]);
    c.push({ type: 'user', parentUuid: a.uuid, sourceToolAssistantUUID: a.uuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: long('a') }] } }, false);
    c.push({ type: 'user', parentUuid: b.uuid, sourceToolAssistantUUID: b.uuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b', content: long('b') }] } });
    c.assistant('msg_q', [{ type: 'text', text: 'done' }]);
  },
};

let n = 0;
function write(shape: (c: Chat) => void, torn = false): { sid: string; file: string; c: Chat; save: () => void } {
  const sid = `11111111-1111-4111-8111-${String(++n).padStart(12, '0')}`;
  const c = chat(sid);
  shape(c);
  const file = join(folder, `${sid}.jsonl`);
  const save = (): void => writeFileSync(file, c.rows.map((r) => `${JSON.stringify(r)}\n`).join('') + (torn ? '{"type":"assistant","uu' : ''));
  save();
  return { sid, file, c, save };
}

const old = async (sid: string) => {
  process.env.CLAUDE_CONFIG_DIR = home;
  try { return await getSessionMessages(sid, { dir: cwd }); } finally { delete process.env.CLAUDE_CONFIG_DIR; }
};

describe('ticket 1983: the large-transcript reader', () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    it(`equals the SDK reader: ${name}`, async () => {
      const { sid, file } = write(shape, name === 'straight');
      expect(await findTranscript(home, sid, cwd)).toBe(file);
      const want = await old(sid);
      expect(want.length).toBeGreaterThan(1);
      const fell: string[] = [];
      const got = await readInWorker({ file, configDir: home, dir: cwd, sid, compactionScanBytes: 0, onFallback: (w) => fell.push(w) });
      expect(fell).toEqual([]);
      expect(JSON.stringify([...got])).toBe(JSON.stringify(want));
      // Ids only, and whole rows from the reply that holds a given entry.
      expect((await readInWorker({ file, configDir: home, dir: cwd, sid, compactionScanBytes: 0, bare: true })).map((r) => r.uuid)).toEqual(want.map((r) => r.uuid));
      const leaf = want.at(-1)!.uuid;
      const part = await readInWorker({ file, configDir: home, dir: cwd, sid, compactionScanBytes: 0, from: leaf });
      expect(part.map((r) => r.uuid)).toEqual(want.map((r) => r.uuid));
      expect(JSON.stringify(part.slice(part.wholeFrom))).toBe(JSON.stringify(want.slice(part.wholeFrom)));
      // The shortcut for a file compacted near its end.
      expect(JSON.stringify([...await readInWorker({ file, configDir: home, dir: cwd, sid })])).toBe(JSON.stringify(want));
    }, 30_000);
  }

  it('reads only the end when the file simply carried on, and agrees with a full read', async () => {
    const t = write((c) => { for (let i = 0; i < 4; i++) c.turn(i); });
    const before = await old(t.sid);
    const since = { fileSize: statSync(t.file).size, leaf: before.at(-1)!.uuid };
    t.c.turn(4); t.save();
    const want = await old(t.sid);
    const got = await readTail(t.file, t.sid, since, statSync(t.file).size);
    expect(got?.tail?.added).toBe(want.length - before.length);
    expect(JSON.stringify([...got!])).toBe(JSON.stringify(want.slice(-got!.length)));
  });

  it('ticket 1998: with the last prompt far back, starts at a later user line and counts the same new rows', async () => {
    const t = write((c) => { for (let i = 0; i < 300; i++) c.turn(i); });
    const before = await old(t.sid);
    const since = { fileSize: statSync(t.file).size, leaf: before.at(-1)!.uuid };
    t.c.turn(300); t.save();
    const want = await old(t.sid);
    const got = await readTail(t.file, t.sid, since, statSync(t.file).size);
    expect(got?.tail?.added).toBe(want.length - before.length);
    expect(got!.length).toBeLessThan(want.length / 4);
    expect(got!.map((r) => r.uuid)).toEqual(want.slice(-got!.length).map((r) => r.uuid));
  });

  it('leaves a compaction, a branch from an earlier point and a rewind to the full read', async () => {
    for (const change of [(c: Chat) => { c.boundary(0); c.turn(9); }, (c: Chat) => { c.rewind(c.rows[0]!.uuid as string); c.turn(9); }, (c: Chat) => { c.rewind(c.rows.at(-7)!.uuid as string); c.turn(9); }]) {
      const t = write((c) => { for (let i = 0; i < 3; i++) c.turn(i); });
      const since = { fileSize: statSync(t.file).size, leaf: (await old(t.sid)).at(-1)!.uuid };
      change(t.c); t.save();
      expect(await readTail(t.file, t.sid, since, statSync(t.file).size)).toBeUndefined();
    }
  });

  it('keeps the mark and the new messages the same through the chat sync on a large file', async () => {
    const t = write((c) => { for (let i = 0; i < 300; i++) c.turn(i); });
    expect(statSync(t.file).size).toBeGreaterThan(4 * 1024 * 1024);
    const scoped = scopedSessionFns(realSessionFns, home);
    const fns: SessionStoreFns = { ...scoped, getSessionInfo: async () => ({ sessionId: t.sid, summary: '', lastModified: statSync(t.file).mtimeMs, fileSize: statSync(t.file).size }) };
    const first = (await transcriptMark(t.sid, { dir: cwd, fns }))!;
    const whole = (await loadClaudeHistory(t.sid, 's', { dir: cwd, fns, now: () => 1 })).messages;
    t.c.turn(300); t.save();
    const hints = { bare: false, from: first.leaf ?? undefined, since: { fileSize: first.fileSize, leaf: first.leaf } };
    const sync: SessionStoreFns = { ...fns, getSessionMessages: (sid, o) => fns.getSessionMessages(sid, { ...o, ...hints }) };
    const next = (await transcriptMark(t.sid, { dir: cwd, fns: sync, known: first }))!;
    const full = (await transcriptMark(t.sid, { dir: cwd, fns }))!;
    expect(next).toEqual(full);
    const part = (await loadClaudeHistory(t.sid, 's', { dir: cwd, fns: sync, now: () => 1 })).messages;
    const all = (await loadClaudeHistory(t.sid, 's', { dir: cwd, fns, now: () => 1 })).messages;
    expect(all.slice(0, whole.length)).toEqual(whole);
    expect(part).toEqual(all.slice(-part.length));
    expect(part.length).toBeGreaterThan(all.length - whole.length);
  }, 60_000);
});
