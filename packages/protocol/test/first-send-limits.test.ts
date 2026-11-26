import { describe, expect, it } from 'vitest';
import { COMPOSER, DRAFT_EDIT, PHONE_REMOTE, SHELL_MODE } from '../src/config.js';
import { CONTROL_LIMITS } from '../src/config-control.js';
import { CONTROL_TOOLS } from '../src/control-tools.js';
import { methods } from '../src/schemas/index.js';

/**
 * IDX-1520: every limit on the path of a first send, as the RPC server checks it (`methods[...].params`), next to what a window,
 * a phone or a tool caller can send. A limit that a person can hit with a normal message is an `it.fails` cell naming its finding.
 */
const P = '11111111-1111-4111-8111-111111111111';
const ok = (m: keyof typeof methods, params: unknown): boolean => (methods[m].params as { safeParse(x: unknown): { success: boolean } }).safeParse(params).success;
const tool = (name: string) => CONTROL_TOOLS.find((t) => t.name === name)!.input;

describe('IDX-1520 limits: session.send (window, phone)', () => {
  it('text has no length cap: 200,000 and 2,000,000 characters pass', () => {
    expect(ok('session.send', { id: 's', input: { text: 'x'.repeat(200_000) } })).toBe(true);
    expect(ok('session.send', { id: 's', input: { text: 'x'.repeat(2_000_000) } })).toBe(true);
  });
  it('an empty or blank text passes the schema (only the window refuses it)', () => {
    expect(ok('session.send', { id: 's', input: { text: '' } })).toBe(true);
    expect(ok('session.send', { id: 's', input: { text: '   ' } })).toBe(true);
  });
  it('images: no count cap on send (the window stops at COMPOSER.maxAttachments)', () => {
    expect(COMPOSER.maxAttachments).toBe(20);
    expect(ok('session.send', { id: 's', input: { text: 'x', images: Array.from({ length: 50 }, (_, i) => `/tmp/${i}.png`) } })).toBe(true);
  });
  it('the phone: one frame is at most PHONE_REMOTE.limits.maxFrameBytes; a 350,000-character CJK message does not fit', () => {
    expect(PHONE_REMOTE.limits.maxFrameBytes).toBe(1_000_000);
    const frame = JSON.stringify({ id: 1, method: 'session.send', params: { id: 's', input: { text: '漢'.repeat(350_000) } } });
    expect(Buffer.byteLength(frame)).toBeGreaterThan(PHONE_REMOTE.limits.maxFrameBytes);
  });
});

describe('IDX-1520 limits: starting a chat', () => {
  it('session.create carries no message text (a project chat has no first-message limit)', () => {
    expect(ok('session.create', { projectId: P, kind: 'claude' })).toBe(true);
  });
  it('session.quickStart firstPrompt: 4,000 passes', () => {
    expect(ok('session.quickStart', { firstPrompt: 'x'.repeat(4000) })).toBe(true);
  });
  // FS-1 (fixed on feat/IDX-1520-long-first-message): the window sends the WHOLE first message as `firstPrompt`.
  it.fails('FS-1: session.quickStart takes a first message over 4,000 characters (it is only a folder-name hint)', () => {
    expect(ok('session.quickStart', { firstPrompt: 'x'.repeat(4001) })).toBe(true);
  });
  it('session.quickStart firstPrompt: measured, the cap does not count UTF-16 units (2,001 emoji = 4,002 units pass; 4,001 emoji fail)', () => {
    expect(ok('session.quickStart', { firstPrompt: '😀'.repeat(2001) })).toBe(true);
    expect(ok('session.quickStart', { firstPrompt: '😀'.repeat(4001) })).toBe(false);
  });
});

describe('IDX-1520 limits: other parts of the composer', () => {
  it('`!` shell mode: SHELL_MODE.commandMaxChars', () => {
    expect(ok('session.runShell', { id: 's', command: 'x'.repeat(SHELL_MODE.commandMaxChars) })).toBe(true);
    expect(ok('session.runShell', { id: 's', command: 'x'.repeat(SHELL_MODE.commandMaxChars + 1) })).toBe(false);
  });
  // FS-13: Ctrl+G "edit in the editor" refuses a draft over DRAFT_EDIT.maxChars with the schema's own words; the box itself holds more.
  it('Ctrl+G: draft.editCreate refuses a draft over DRAFT_EDIT.maxChars (FS-13 evidence)', () => {
    expect(ok('draft.editCreate', { text: 'x'.repeat(DRAFT_EDIT.maxChars) })).toBe(true);
    expect(ok('draft.editCreate', { text: 'x'.repeat(DRAFT_EDIT.maxChars + 1) })).toBe(false);
  });
});

describe('IDX-1520 limits: tool callers (idx-mcp)', () => {
  it('idx_chat_create message and idx_chat_send text: CONTROL_LIMITS.textMaxChars', () => {
    expect(CONTROL_LIMITS.textMaxChars).toBe(20_000);
    expect(tool('idx_chat_send').safeParse({ chatId: 's', text: 'x'.repeat(20_000) }).success).toBe(true);
    expect(tool('idx_chat_send').safeParse({ chatId: 's', text: 'x'.repeat(20_001) }).success).toBe(false);
    expect(tool('idx_chat_create').safeParse({ projectId: P, cli: 'claude', message: 'x'.repeat(20_001) }).success).toBe(false);
  });
  it('idx_chat_send: a blank text passes (min(1) counts the spaces)', () => {
    expect(tool('idx_chat_send').safeParse({ chatId: 's', text: '   ' }).success).toBe(true);
  });
  it('idx_worker_start task and idx_worker_note text: 4,000', () => {
    expect(tool('idx_worker_start').safeParse({ cli: 'claude', task: 'x'.repeat(4001) }).success).toBe(false);
    expect(tool('idx_worker_note').safeParse({ workerId: 'w', text: 'x'.repeat(4001) }).success).toBe(false);
  });
});
