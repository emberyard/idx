import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CursorAcpDriver } from '@idx/adapter-cursor';
import { GeminiAcpDriver } from '@idx/adapter-gemini';
import { GrokDriver } from '@idx/adapter-grok';
import type { SessionDriver } from '@idx/protocol/driver';
import { composePack } from '@idx/protocol/working-rules';
import { projectContextLine } from '@idx/protocol/config-project-context';

// IDX-547: the REAL drivers over the fake CLIs (scripts/live). The fakes refuse a prompt that is not an array of content blocks.
const live = (f: string) => fileURLToPath(new URL(`../../../scripts/live/${f}`, import.meta.url));
/** The gemini fake is not executable in the repo (the live harness runs it through node); a one-line wrapper gives the driver a binary to spawn. */
function wrapped(script: string): string {
  const p = join(mkdtempSync(join(tmpdir(), 'idx-rules-bin-')), 'fake-gemini');
  writeFileSync(p, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(p, 0o755);
  return p;
}
const FAKES = { grok: live('fake-grok.mjs'), cursor: live('fake-cursor-acp.mjs'), gemini: wrapped(live('fake-gemini-acp.mjs')) } as const;
const PACK = `${projectContextLine({ name: 'Alpha', path: '/p/alpha', kind: 'sandbox' })}\n\n${composePack().text}`; // IDX-1836: the where-you-are line leads the hidden context

const drivers: SessionDriver[] = [];
afterEach(async () => { await Promise.all(drivers.splice(0).map((d) => d.stop())); });

function rig(kind: keyof typeof FAKES) {
  const dir = mkdtempSync(join(tmpdir(), `idx-rules-${kind}-`));
  const logFile = join(dir, 'log.jsonl');
  writeFileSync(logFile, '');
  const env = { ...process.env, FAKE_GROK_LOG: logFile, FAKE_CURSOR_LOG: logFile, FAKE_CURSOR_HOME: join(dir, 'home'), FAKE_GEMINI_LOG: logFile };
  const d: SessionDriver = kind === 'grok' ? new GrokDriver('s1', { grokPath: () => FAKES.grok, baseEnv: env, handshakeTimeoutMs: 8000, quietHintMs: 60_000 })
    : kind === 'cursor' ? new CursorAcpDriver('s1', { cursorPath: () => FAKES.cursor, baseEnv: env, quietHintMs: 60_000 })
      : new GeminiAcpDriver('s1', { geminiPath: () => FAKES.gemini, baseEnv: env });
  drivers.push(d);
  const statuses: string[] = [];
  const shown: string[] = [];
  d.events.on('status', (s) => statuses.push(s.status));
  d.events.on('message', (m) => { if (m.role === 'user') shown.push(JSON.stringify(m.parts)); });
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { event: string; blocks?: Array<{ type: string; text?: string }> });
  const until = async (what: string, f: () => boolean) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 8000) throw new Error(`timed out: ${what}; saw ${statuses.join(',')}`); await new Promise((r) => setTimeout(r, 15)); } };
  return { d, dir, log, statuses, shown, until };
}

describe('IDX-547 the pack reaches each ACP CLI as its own text block ahead of the first message', () => {
  for (const kind of ['grok', 'cursor', 'gemini'] as const) {
    it(`${kind}: session/prompt = [pack, message]; the chat shows only the message; the fake accepted the shape`, async () => {
      const t = rig(kind);
      await t.d.start({ cwd: t.dir, mode: 'ask', profileEnv: {} });
      expect(t.d.acceptsContext).toBe(true);
      await t.d.send({ text: 'hello', context: PACK });
      await t.until('done', () => t.statuses.at(-1) === 'done' || t.statuses.at(-1) === 'idle' && t.statuses.includes('working'));
      const prompt = t.log().find((l) => l.event === 'prompt');
      expect(prompt?.blocks).toEqual([{ type: 'text', text: PACK.slice(0, 4000) }, { type: 'text', text: 'hello' }]);
      expect(t.log().some((l) => l.event === 'prompt_rejected')).toBe(false);
      expect(t.shown.join('')).toContain('hello');
      expect(t.shown.join('')).not.toContain('IDX working rules');
    });
  }
});

describe('IDX-547 the fake CLIs reject a wrong prompt shape (so a delivery bug cannot pass)', () => {
  const handshake: Record<keyof typeof FAKES, Array<Record<string, unknown>>> = {
    grok: [{ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } }, { id: 2, method: 'session/new', params: { cwd: tmpdir(), mcpServers: [] } }],
    cursor: [{ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } }, { id: 2, method: 'session/new', params: { cwd: tmpdir(), mcpServers: [] } }],
    gemini: [{ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } }, { id: 2, method: 'session/new', params: { cwd: tmpdir(), mcpServers: [] } }],
  };
  for (const kind of ['grok', 'cursor', 'gemini'] as const) {
    it(`${kind}: a string prompt and a block without text get a JSON-RPC error, not a turn`, async () => {
      const dir = mkdtempSync(join(tmpdir(), `idx-rules-bad-${kind}-`));
      const args = kind === 'grok' ? ['agent', '--no-leader', 'stdio'] : kind === 'cursor' ? ['acp'] : ['--acp'];
      const child = spawn(FAKES[kind], args, { env: { ...process.env, FAKE_CURSOR_HOME: join(dir, 'home') }, stdio: ['pipe', 'pipe', 'ignore'] });
      const lines: Array<Record<string, any>> = [];
      let buf = '';
      child.stdout.on('data', (c: Buffer) => { buf += c.toString(); const parts = buf.split('\n'); buf = parts.pop() ?? ''; for (const l of parts) if (l.trim()) { try { lines.push(JSON.parse(l)); } catch { /* ignore */ } } });
      const write = (o: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
      const waitFor = async (f: () => Record<string, any> | undefined) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > 6000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 15)); } };
      try {
        for (const m of handshake[kind]) { write(m); await waitFor(() => lines.find((l) => l.id === m.id)); }
        const sessionId = lines.find((l) => l.id === 2)!.result.sessionId as string;
        write({ id: 3, method: 'session/prompt', params: { sessionId, prompt: 'just a string' } });
        expect((await waitFor(() => lines.find((l) => l.id === 3))).error?.code).toBe(-32602);
        write({ id: 4, method: 'session/prompt', params: { sessionId, prompt: [{ type: 'text' }] } });
        expect((await waitFor(() => lines.find((l) => l.id === 4))).error?.code).toBe(-32602);
      } finally { child.kill(); }
    });
  }
});
