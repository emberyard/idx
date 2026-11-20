import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { MessageView, resultsOf } from './parts/Message';
import { workingLine } from './screens/Chat';

afterEach(cleanup);

const msg = (id: string, role: Message['role'], parts: Message['parts'], ts = 1): Message => ({ id, sessionId: 's', role, parts, ts });
const log = ['ok 1 test', 'FAIL gateway.test.ts > pairs 25: expected token', 'FAIL gateway.test.ts > pairs 26: expected token', 'TypeError: x is not a function'].join('\n');

describe('a failed step on phone web (IDX-1244)', () => {
  it('leads with one plain sentence; the command and raw log are behind Show details', async () => {
    const messages = [
      msg('a', 'assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'pnpm -r test' } }]),
      msg('t', 'tool', [{ type: 'tool_result', id: 'b', output: log, isError: true }]),
    ];
    render(<MessageView m={messages[0]!} results={resultsOf(messages)} />);
    expect(screen.getByTestId('step-failed-sentence')).toHaveTextContent('2 tests failed in gateway.test.ts.');
    expect(screen.getByTestId('step-details')).not.toHaveAttribute('open');
    expect(screen.getByText(PHONE_CHAT_V2.copy.showDetails)).toBeTruthy();
    await userEvent.click(screen.getByText(PHONE_CHAT_V2.copy.showDetails));
    expect(screen.getByTestId('step-details')).toHaveAttribute('open');
    expect(screen.getByTestId('failed-output')).toHaveTextContent(/TypeError/);
  });

  it('an unrecognised failure is a neutral sentence, never a made-up fact', () => {
    const messages = [
      msg('a', 'assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'npm test' } }]),
      msg('t', 'tool', [{ type: 'tool_result', id: 'b', output: 'npm ERR! Missing script: "test"', isError: true }]),
    ];
    render(<MessageView m={messages[0]!} results={resultsOf(messages)} />);
    expect(screen.getByTestId('step-failed-sentence')).toHaveTextContent('This step failed. See the details.');
  });
});

describe('parallel running steps on phone web (IDX-1244)', () => {
  const reads = ['a.ts', 'b.ts', 'c.ts'].map((f, i) => ({ type: 'tool_use' as const, id: `r${i}`, name: 'Read', input: { file_path: `/p/${f}` } }));
  const turn = [msg('u', 'user', [{ type: 'text', text: 'go' }], 1000), msg('a', 'assistant', reads, 2000)];

  it('the live line counts several running steps', () => {
    expect(workingLine(turn, 5000, undefined, new Map())).toContain(PHONE_CHAT_V2.copy.runningMany(3));
  });

  it('a finished step is not counted as running', () => {
    const done = new Map([['r0', { isError: false, output: 'ok' }]]);
    expect(workingLine(turn, 5000, undefined, done)).toContain(PHONE_CHAT_V2.copy.runningMany(2));
    const two = new Map([['r0', { isError: false, output: 'ok' }], ['r1', { isError: false, output: 'ok' }]]);
    expect(workingLine(turn, 5000, undefined, two)).toContain('c.ts');
  });
});
