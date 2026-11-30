import { describe, expect, it } from 'vitest';
import { SEND_LATENCY } from '@idx/protocol/config';
import type { Permission } from '@idx/protocol/schemas';
import { machineWords, phoneTooLong, rpcReason, safeBatchOf } from '../src/index.ts';

/* IDX-1529: phone parity fixes in the shared logic (both phone apps use these). */

describe('phoneTooLong: said before anything is made', () => {
  it('is null when it fits and the one plain sentence when it does not', () => {
    expect(phoneTooLong('a'.repeat(SEND_LATENCY.phoneMaxChars))).toBeNull();
    expect(phoneTooLong('a'.repeat(SEND_LATENCY.phoneMaxChars + 1))).toBe(SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars));
  });
});

describe('rpcReason never shows schema or RPC text as the reason', () => {
  it.each([
    'Invalid input: expected string, received undefined',
    'Required',
    'Unknown method session.setModel',
    'TypeError: x is not a function',
  ])('%s becomes the plain sentence, with the raw words kept as detail', (raw) => {
    const r = rpcReason(raw);
    expect(r.text).not.toBe(raw);
    expect(r.detail).toBe(raw);
    expect(machineWords(raw)).toBe(true);
  });

  it('a refusal the Mac worded itself is still shown as written', () => {
    for (const said of ['This is not available from a phone.', 'This account is billed per token. Start it on the Mac the first time.', 'Change to Run without asking on the Mac.']) {
      expect(rpcReason(said).text).toBe(said);
    }
  });
});

describe('safeBatchOf: one "Allow all safe" rule for both phone apps', () => {
  const req = (id: string, level: 'safe' | 'caution' | 'serious' | undefined, extra: Partial<Permission> = {}): Permission => ({
    id, sessionId: `s-${id}`, tool: 'Bash', ts: 1, input: { command: 'ls' }, ...(level ? { risk: { level, reason: 'r' } } : {}), ...extra,
  } as unknown as Permission);

  it('takes only a request the Mac judged low whose shared tier is low; never held, medium, high or unrated', () => {
    const waiting = {
      a: req('a', 'safe'), b: req('b', 'caution'), c: req('c', 'serious'), d: req('d', undefined), e: req('e', 'safe', { held: { reason: 'x' } } as unknown as Partial<Permission>),
      f: req('f', 'safe', { input: { command: 'rm -rf /' } } as Partial<Permission>),
    };
    expect(safeBatchOf(['a', 'b', 'c', 'd', 'e', 'f'], waiting).map((x) => x.requestId)).toEqual(['a']);
  });
});

describe('taskLabel: a sub-agent or job row always has a name (desktop IDX-1515)', () => {
  it('uses purpose, then description, then agent type; never empty and never the raw task type', async () => {
    const { taskLabel } = await import('../src/index.ts');
    const { CHAT_AGENTS } = await import('@idx/protocol/config-chat-agents');
    expect(taskLabel({ purpose: 'Check the build', description: 'x' })).toBe('Check the build');
    expect(taskLabel({ purpose: '  ', description: 'Run tests' })).toBe('Run tests');
    expect(taskLabel({ description: '', subagentType: 'Explore' })).toBe('Explore');
    expect(taskLabel({ description: '' })).toBe(CHAT_AGENTS.copy.jobFallback);
  });

  it('the iPhone thread shows a task row that has no card of its own', async () => {
    const { piecesOf } = await import('../src/index.ts');
    const parts = [{ type: 'task', taskId: 't1', taskType: 'local_bash', description: 'Watch the build' }];
    const pieces = piecesOf('m1', parts as never, new Map(), false);
    expect(pieces.map((x) => (x.kind === 'note' ? x.text : x.kind))).toEqual(['Watch the build']);
  });
});
