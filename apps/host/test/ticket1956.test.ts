import { describe, expect, it } from 'vitest';
import { SteeredMessages, type DriverMessage } from '@idx/protocol';
import { judgeContextFromWire, judgeTool } from '@idx/protocol/approvals';
import { canTakeBackQueued, sendingCopy } from '@idx/protocol/config';
import { alwaysAllowed, moreThanAnEdit, rememberAlways, type AlwaysStore } from '../src/approvals/always-memory.js';

const steered = () => {
  const out: Array<[string, string]> = [];
  const s = new SteeredMessages({
    message: (m) => { out.push([m.queued ? 'queued' : 'sent', m.id]); },
    returned: (r) => { out.push([r.maybeRead ? 'back?' : 'back', r.id]); },
  });
  const hold = (id: string): void => s.hold({ id, sessionId: 's', role: 'user', ts: 0, parts: [] } as DriverMessage, { id, text: id, images: [] });
  return { s, out, hold };
};

describe('ticket 1956: a steered message is queued until the agent has it', () => {
  it('a Stop gives back what was not proven read; a finished turn delivers it once', () => {
    const { s, out, hold } = steered();
    hold('a'); hold('b'); s.sending('b'); s.accepted('b');
    s.turnEnded('stopped');
    s.delivered('b'); // already returned: nothing more
    hold('c'); s.sending('c'); s.turnEnded('done'); s.accepted('c'); s.turnEnded('stopped');
    expect(out).toEqual([['queued', 'a'], ['queued', 'b'], ['back', 'a'], ['back?', 'b'], ['queued', 'c'], ['sent', 'c']]);
  });
  it('a refused one is kept for the next turn; a failed turn leaves it to the host', () => {
    const { s, out, hold } = steered();
    hold('a'); s.sending('a'); s.refused('a'); s.turnEnded('done');
    expect(s.has('a')).toBe(true);
    s.turnEnded('failed');
    expect(out).toEqual([['queued', 'a']]);
  });
  it('a redirect still sends what the CLI never took', () => {
    const { s, out, hold } = steered();
    hold('a'); s.turnEnded('stopped', true);
    expect(s.has('a')).toBe(true);
    expect(out).toEqual([['queued', 'a']]);
  });
  it('a queued message a CLI cannot return offers no take-back on any device', () => {
    expect(canTakeBackQueued('cli', 'codex')).toBe(false);
    expect(canTakeBackQueued(undefined, 'opencode')).toBe(false);
    expect(canTakeBackQueued('host', 'codex')).toBe(true);
    expect(canTakeBackQueued('cli', 'claude')).toBe(true);
  });
  it('Send now is offered only where the driver can cut in', () => {
    expect(sendingCopy('claude').noNow).toBeUndefined();
    for (const k of ['codex', 'opencode', 'gemini', 'grok'] as const) expect(sendingCopy(k).noNow).toBeDefined();
  });
});

describe('ticket 1956: one Always allow memory, kept in the database', () => {
  const store = (): AlwaysStore => {
    const rows = new Map<string, string>();
    return { ledgerGet: (k) => rows.get(k), ledgerSet: (k, v) => { if (v === undefined) rows.delete(k); else rows.set(k, v); } };
  };
  const bash = (command: string) => ({ tool: 'Bash', input: { command } });
  it('covers what the button says, per chat', () => {
    const db = store();
    rememberAlways(db, 's', bash('git status --short'));
    expect(alwaysAllowed(db, 's', 'opencode', '/p', bash('git status -v'))).toBe(true);
    expect(alwaysAllowed(db, 's', 'opencode', '/p', bash('git status && rm x'))).toBe(false);
    expect(alwaysAllowed(db, 'other', 'opencode', '/p', bash('git status'))).toBe(false);
    expect(alwaysAllowed(db, 's', 'cursor', '/p', bash('git status -v'))).toBe(false);
    expect(alwaysAllowed(db, 's', 'cursor', '/p', bash('git status --short'))).toBe(true);
  });
  it('a placeholder is never remembered and an edit never reaches outside the chat folder', () => {
    const db = store();
    rememberAlways(db, 's', { tool: 'Bash', input: { commandPending: true } });
    expect(alwaysAllowed(db, 's', 'grok', '/p', bash('ls'))).toBe(false);
    rememberAlways(db, 's', { tool: 'Edit', input: { file_path: '/p/a.ts' } });
    expect(alwaysAllowed(db, 's', 'grok', '/p', { tool: 'Edit', input: { file_path: '/p/b.ts' } })).toBe(true);
    expect(alwaysAllowed(db, 's', 'grok', '/p', { tool: 'Edit', input: { file_path: '/etc/hosts' } })).toBe(false);
  });
  it('a remembered edit covers no delete, no move (Codex, ACP, patch text) and no new folder', () => {
    const db = store();
    const edit = (input: Record<string, unknown>) => ({ tool: 'Edit', input });
    const codex = (change: Record<string, unknown>) => edit({ file_path: '/p/a.md', changes: [{ path: '/p/a.md', ...change }] });
    rememberAlways(db, 's', edit({ file_path: '/p/a.md' }));
    const ok = (p: { tool: string; input: unknown }) => alwaysAllowed(db, 's', 'codex', '/p', p);
    expect(ok(codex({ kind: 'update' }))).toBe(true);
    for (const p of [
      codex({ kind: 'update', move_path: '/Users/x/Documents/a.md' }),
      codex({ kind: 'update', move_path: '/p/b.md' }),
      codex({ kind: 'delete' }),
      edit({ file_path: '/p/a.md', kind: 'delete' }),
      edit({ file_path: '/p/a.md', kind: 'move', paths: ['/p/a.md'] }),
      edit({ file_path: '/p/a.md', raw: { patchText: '*** Begin Patch\n*** Delete File: a.md\n' } }),
      edit({ file_path: '/p/a.md', grantRoot: '/Users/x' }),
    ]) { expect(moreThanAnEdit(p.tool, p.input)).toBe(true); expect(ok(p)).toBe(false); }
    // Every file a patch names counts, not only the first.
    expect(ok(edit({ file_path: '/p/a.md', raw: { patchText: '*** Update File: a.md\n*** Update File: /etc/hosts\n' } }))).toBe(false);
  });
});

describe('ticket 1956: MCP names are judged by whole words', () => {
  const level = (tool: string): string => judgeTool(`mcp__x__${tool}`, {}, judgeContextFromWire('/p', '/h')).level;
  it('plain reads are not high risk; acting words still are', () => {
    for (const t of ['get_posts', 'list_payments', 'get_deployment', 'get_execution', 'getPosts']) expect(level(t)).toBe('safe');
    for (const t of ['send_email', 'find_and_delete', 'create_deployment', 'run_python', 'deleteItem', 'get_or_create_share_link']) expect(level(t)).toBe('serious');
  });
});
