import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GrokDriver } from '@idx/adapter-grok';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from '../session-env.js';

/**
 * IDX-552 fault injection, CLI side. A real chat through the real SessionService and the REAL Grok driver (so the real ACP
 * connection and process handling) on the fake `grok` with its in-turn faults. Whatever the CLI does, the person's own message
 * and everything the CLI said before it broke stay in the chat, the chat says plainly what happened, and it can be used again.
 * (Start faults are IDX-551's, in grok-driver.test.ts; the Claude/Cursor/Gemini drivers share the same ACP connection class or
 * the SDK transport and have their own fault cases.) No network, no login, no real CLI.
 */
const FAKE = fileURLToPath(new URL('../../../../scripts/live/fake-grok.mjs', import.meta.url));
let env: SessionEnv | undefined;
let scratch: string | undefined;
afterEach(async () => {
  await env?.sessions.stopAll?.().catch(() => undefined);
  env?.cleanup(); env = undefined;
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});
const until = async (what: string, f: () => boolean, ms = 10_000) => {
  const t = Date.now();
  while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)); }
};

function setup(extra: Record<string, string> = {}) {
  scratch = mkdtempSync(join(tmpdir(), 'idx-faults-'));
  const logFile = join(scratch, 'log.jsonl');
  writeFileSync(logFile, '');
  env = makeSessionEnv({
    grokDriver: (sessionId) => new GrokDriver(sessionId, {
      grokPath: () => FAKE, baseEnv: { PATH: process.env.PATH, FAKE_GROK_LOG: logFile, ...extra },
      handshakeTimeoutMs: 8000, quietHintMs: 60_000, turnEndGraceMs: 200, cancelGraceMs: 300,
    }),
  });
  const e = env;
  const spawns = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { event: string; pid: number }).filter((l) => l.event === 'spawn');
  const open = async () => {
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'grok' });
    await until('idle', () => e.sessions.get(s.id).status === 'idle');
    return s.id;
  };
  const rows = (id: string) => e.sessions.messages(id).messages;
  const userTexts = (id: string) => rows(id).filter((m) => m.role === 'user').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text);
  const assistantText = (id: string) => rows(id).filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('');
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return { e, open, rows, userTexts, assistantText, spawns, alive };
}

describe('a CLI that breaks in the middle of a turn', () => {
  it('exits 0 mid-stream: the message and the partial answer stay, the chat says it stopped in plain words, and the next send starts a new process', async () => {
    const t = setup();
    const id = await t.open();
    await t.e.sessions.send(id, { text: '!exit-mid please' });
    await until('error', () => t.e.sessions.get(id).status === 'error');
    const chat = t.e.sessions.get(id);
    expect(chat.lastError).toMatch(/^Grok stopped unexpectedly \(exit 0\)/);
    expect(chat.lastError).not.toMatch(/at .*\.(ts|js):\d+|\bErrno\b|undefined/); // plain words, no stack
    expect(t.userTexts(id)).toEqual(['!exit-mid please']); // what the person typed is kept
    expect(t.assistantText(id)).toContain('partial answer before the crash'); // and what the CLI said before it broke
    await t.e.sessions.send(id, { text: 'are you back' });
    await until('done', () => t.e.sessions.get(id).status === 'done');
    expect(t.assistantText(id)).toContain('fake Grok');
    expect(t.userTexts(id)).toEqual(['!exit-mid please', 'are you back']);
    expect(t.spawns().length).toBe(2);
  });

  it('prints a crash report and exits 0: the report is in the chat\'s error, not a hang and not a lost chat', async () => {
    const t = setup();
    const id = await t.open();
    await t.e.sessions.send(id, { text: '!exit-junk' });
    await until('error', () => t.e.sessions.get(id).status === 'error');
    expect(t.e.sessions.get(id).lastError).toMatch(/Grok stopped unexpectedly/);
    expect(t.userTexts(id)).toEqual(['!exit-junk']);
  });

  it('prints non-protocol lines in the middle of a turn: ignored, the answer still arrives, nothing is lost', async () => {
    const t = setup();
    const id = await t.open();
    await t.e.sessions.send(id, { text: '!junk' });
    await until('done', () => t.e.sessions.get(id).status === 'done');
    expect(t.assistantText(id)).toBe('answer after junk');
    expect(t.e.sessions.get(id).lastError ?? null).toBeNull();
  });

  it('sends enormous lines (3 MB of junk, a 3 MB answer chunk): handled without a crash, and the long answer is stored whole', async () => {
    const t = setup();
    const id = await t.open();
    await t.e.sessions.send(id, { text: '!huge' });
    await until('done', () => t.e.sessions.get(id).status === 'done', 30_000);
    const text = t.assistantText(id);
    expect(text.startsWith('big:xxxx')).toBe(true);
    expect(text.endsWith('x:end')).toBe(true);
    expect(text.length).toBeGreaterThan(3_000_000);
    expect(t.userTexts(id)).toEqual(['!huge']);
    await t.e.sessions.send(id, { text: 'still fine?' });
    await until('second done', () => t.e.sessions.get(id).status === 'done' && t.userTexts(id).length === 2);
  });

  it('hangs for good (no answer, ignores cancel): Stop gives the chat back, quitting kills the process, the message stays', async () => {
    const t = setup({ FAKE_GROK_LOSE_ALL: '*' });
    const id = await t.open();
    await t.e.sessions.send(id, { text: '!lose forever' });
    await until('working', () => t.e.sessions.get(id).status === 'working');
    const pid = t.spawns()[0]!.pid;
    const t0 = Date.now();
    await t.e.sessions.interrupt(id); // the Stop button: the agent ignores the cancel, so IDX must not wait on it for ever
    await until('not working', () => t.e.sessions.get(id).status !== 'working', 8000);
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(t.userTexts(id)).toEqual(['!lose forever']);
    await t.e.sessions.stopAll(); // quitting: nothing is left running
    await until('process gone', () => !t.alive(pid), 5000);
    expect(t.userTexts(id)).toEqual(['!lose forever']);
  });
});
