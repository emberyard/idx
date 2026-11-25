import { describe, expect, it } from 'vitest';
import { redactCliOutput } from '../src/observability.js';
import { describeStartProblem } from '../src/config-start-failure.js';

// IDX-1434: the shape a signed-out start printed (ONB lane, 25 Nov 2026): the CLI echoed its launch line, chat token included.
const TOKEN = 'a'.repeat(8) + '0123456789abcdef'.repeat(3) + 'b'.repeat(8);
const LEAK = `Claude failed to start: Claude Code process exited with code 2. stderr: -onb/packages/mcp/dist/bin.js","--data-dir","/tmp/idx/data"],"env":{"ELECTRON_RUN_AS_NODE":"1","IDX_CHAT_ID":"bb593a3f-c0b1-4660-9956-93018eaf8166","IDX_CHAT_TOKEN":"${TOKEN}"}}}} --setting-sources=user,project,local --permission-mode=acceptEdits`;

describe('redactCliOutput (IDX-1434)', () => {
  it('removes the chat token and the env map from an echoed launch line', () => {
    const out = redactCliOutput(LEAK);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('IDX_CHAT_ID');
    expect(out).toContain('Claude failed to start');
    expect(out).toContain('--permission-mode=acceptEdits');
  });
  it('cuts a whole --mcp-config JSON up to the next flag', () => {
    const out = redactCliOutput(`claude --mcp-config {"mcpServers":{"idx":{"command":"x","env":{"IDX_CHAT_TOKEN":"${TOKEN}"}}}} --print`);
    expect(out).toBe('claude --mcp-config [hidden] --print');
  });
  it('hides IDX_*TOKEN assignments in env dumps', () => {
    expect(redactCliOutput('IDX_CHAT_TOKEN=abc123 next')).toMatch(/^IDX_CHAT_TOKEN=\[(hidden|redacted)\] next$/);
  });
  it('keeps ordinary error text and is idempotent', () => {
    const plain = 'Not logged in · Please run /login';
    expect(redactCliOutput(plain)).toBe(plain);
    const once = redactCliOutput(LEAK);
    expect(redactCliOutput(once)).toBe(once);
  });
  it('describeStartProblem never shows a token from the last lines', () => {
    const out = describeStartProblem({ cli: 'Grok', kind: 'garbage', lines: [`--mcp-config {"env":{"IDX_CHAT_TOKEN":"${TOKEN}"}}`] });
    expect(out).not.toContain(TOKEN);
  });
});
