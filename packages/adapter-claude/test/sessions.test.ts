import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { listClaudeSessions, loadClaudeHistory, transcriptMark } from '../src/sessions.js';
import type { SessionStoreFns } from '../src/transport.js';

const row = (type: SessionMessage['type'], uuid: string, message: unknown): SessionMessage =>
  ({ type, uuid, session_id: 'p1', message, parent_tool_use_id: null, parent_agent_id: null }) as SessionMessage;

describe('sessions', () => {
  it('lists sessions with title fallback and includeProgrammatic', async () => {
    const listSessions = vi.fn(async () => [
      { sessionId: 'a', summary: 'Auto summary', customTitle: 'My title', lastModified: 2, cwd: '/p', gitBranch: 'main', createdAt: 1 },
      { sessionId: 'b', summary: 'Only summary', lastModified: 1 },
    ]);
    const fns = { listSessions, getSessionInfo: vi.fn(), getSessionMessages: vi.fn() } as unknown as SessionStoreFns;
    expect(await listClaudeSessions({ dir: '/p', limit: 50 }, fns)).toEqual([
      { providerSessionId: 'a', title: 'My title', lastModified: 2, cwd: '/p', gitBranch: 'main', createdAt: 1, firstPrompt: undefined },
      { providerSessionId: 'b', title: 'Only summary', lastModified: 1, cwd: undefined, gitBranch: undefined, createdAt: undefined, firstPrompt: undefined },
    ]);
    expect(listSessions).toHaveBeenCalledWith({ dir: '/p', limit: 50, includeProgrammatic: true });
  });
  it('imports history: merges assistant blocks by message id, maps tool results, records checkpoints', async () => {
    const rows = [
      row('user', 'u1', { role: 'user', content: 'fix it' }),
      row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'Looking.' }] }),
      row('assistant', 'a2', { id: 'msg_1', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a' } }] }),
      row('user', 'u2', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'data' }] }),
    ];
    const fns = { listSessions: vi.fn(), getSessionInfo: vi.fn(), getSessionMessages: vi.fn(async () => rows) } as unknown as SessionStoreFns;
    const h = await loadClaudeHistory('p1', 'idx-s1', { fns, now: () => 9 });
    expect(h.messages).toEqual([
      { id: 'u1', sessionId: 'idx-s1', role: 'user', ts: 9, parts: [{ type: 'text', text: 'fix it' }] },
      { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 9, parts: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a' } }] },
      { id: 'tool:t1', sessionId: 'idx-s1', role: 'tool', ts: 9, parts: [{ type: 'tool_result', id: 't1', output: 'data', isError: false }] },
    ]);
    expect(h.checkpoints).toEqual([{ messageId: 'u1', checkpointId: 'u1' }]);
  });
  it('IDX-224 imports the images a person sent from the CLI record (base64 blocks) as files; the meta source note stays hidden', async () => {
    const png = Buffer.from('\x89PNG\r\n\x1a\nDATA', 'latin1');
    const b64 = png.toString('base64');
    const rows = [
      row('user', 'u1', { role: 'user', content: [{ type: 'text', text: 'can you see this' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } }] }),
      { ...row('user', 'u1m', { role: 'user', content: [{ type: 'text', text: '[Image: source: /private/tmp/claude-501/x/images/1.png]' }] }), isMeta: true } as SessionMessage,
      row('user', 'u2', { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } }] }),
      row('user', 'u3', { role: 'user', content: [{ type: 'text', text: 'broken' }, { type: 'image', source: { type: 'url', url: 'https://x/y.png' } }] }),
    ];
    const fns = { listSessions: vi.fn(), getSessionInfo: vi.fn(), getSessionMessages: vi.fn(async () => rows) } as unknown as SessionStoreFns;
    const saveImage = vi.fn(async (bytes: Buffer, type: string) => `/data/screenshots/${bytes.length}.${type.split('/')[1]}`);
    const h = await loadClaudeHistory('p1', 'idx-s1', { fns, now: () => 9, saveImage });
    expect(saveImage).toHaveBeenCalledTimes(2);
    expect(saveImage.mock.calls[0]![0].equals(png)).toBe(true);
    expect(h.messages.map((m) => m.parts)).toEqual([
      [{ type: 'text', text: 'can you see this' }, { type: 'image', path: `/data/screenshots/${png.length}.png` }],
      [{ type: 'image', path: `/data/screenshots/${png.length}.jpeg` }],
      [{ type: 'text', text: 'broken' }],
    ]);
    // without a saver (older callers) nothing about text rows changes
    expect((await loadClaudeHistory('p1', 'idx-s1', { fns, now: () => 9 })).messages.map((m) => m.parts.length)).toEqual([1, 1]);
  });
  it('IDX-63 transcriptMark: leaf = newest main-chain uuid; an unchanged file is not read again', async () => {
    const rows = [row('user', 'u1', { role: 'user', content: 'hi' }), row('assistant', 'a1', { id: 'm1', content: [] })];
    const getSessionMessages = vi.fn(async () => rows);
    const getSessionInfo = vi.fn(async () => ({ sessionId: 'p1', summary: 's', lastModified: 50, fileSize: 900 }));
    const fns = { listSessions: vi.fn(), getSessionInfo, getSessionMessages } as unknown as SessionStoreFns;
    const mark = await transcriptMark('p1', { dir: '/p', fns });
    expect(mark).toEqual({ lastModified: 50, fileSize: 900, leaf: 'a1', rows: 2, ids: ['u1', 'a1'] });
    expect(getSessionInfo).toHaveBeenCalledWith('p1', { dir: '/p' });
    expect(await transcriptMark('p1', { dir: '/p', fns, known: mark })).toBe(mark);
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
  });
  it('IDX-63 transcriptMark: unknown conversation → undefined', async () => {
    const fns = { listSessions: vi.fn(), getSessionInfo: vi.fn(async () => undefined), getSessionMessages: vi.fn() } as unknown as SessionStoreFns;
    expect(await transcriptMark('nope', { fns })).toBeUndefined();
  });
});
