import { describe, expect, it } from 'vitest';
import { PLAIN_TOOLS } from '../src/config.js';
import { CONTROL_TOOLS } from '../src/control-tools.js';
import { endedByRestartText, judgeJobFailure, plainMcpStep, type JobFailureFacts } from '../src/job-failure.js';
import { jobTitleFrom } from '../src/jobs.js';
import { stepTitle, stepTitleNow } from '../src/step-line.js';

const idle: JobFailureFacts = { endedByRestart: false, chatWorking: false, helperRunning: false, agentTookIt: false, exitKnown: true };

describe('IDX-1627 judgeJobFailure: who must act when a background job fails', () => {
  it.each([
    ['idle chat, no helper, result not taken', idle, 'needs_you'],
    ['a turn is running (the agent reads it at its next tool boundary)', { ...idle, chatWorking: true }, 'quiet'],
    ['a helper is running (a job a helper started belongs to that chat)', { ...idle, helperRunning: true }, 'quiet'],
    ['the agent woke and took the result', { ...idle, agentTookIt: true }, 'quiet'],
    ['a detached job: the exit code is never known', { ...idle, exitKnown: false }, 'quiet'],
    ['ended because the app restarted', { ...idle, endedByRestart: true }, 'stopped_by_restart'],
    ['restart wins over everything else', { ...idle, endedByRestart: true, chatWorking: true, exitKnown: false }, 'stopped_by_restart'],
  ] as const)('%s', (_name, facts, verdict) => {
    expect(judgeJobFailure(facts)).toBe(verdict);
  });
  it('knows the words a restart writes on a task', () => {
    expect(endedByRestartText('IDX restarted', ['IDX restarted'])).toBe(true);
    expect(endedByRestartText('exit 1', ['IDX restarted'])).toBe(false);
    expect(endedByRestartText(undefined, ['IDX restarted'])).toBe(false);
  });
});

describe('IDX-1627 plain tool names', () => {
  it('names every tool the app\'s own server offers', () => {
    for (const t of CONTROL_TOOLS) expect(PLAIN_TOOLS.idx[t.name], t.name).toBeTruthy();
  });
  it('reads the wait tool in words, never its id or arguments', () => {
    expect(plainMcpStep('mcp__idx__idx_chat_wait')).toBe('Waiting for a chat to finish');
    expect(stepTitleNow('mcp__idx__idx_chat_wait', { chatId: '13ee0000', timeoutSec: 120 })).toBe('Waiting for a chat to finish');
    expect(stepTitle('mcp__idx__idx_chat_wait', { chatId: '13ee0000' })).toBe('Waiting for a chat to finish');
  });
  it('says "Using <server> tool" for any other MCP tool and leaves built-in tools alone', () => {
    expect(plainMcpStep('mcp__yantra__task_create')).toBe('Using yantra tool');
    expect(plainMcpStep('mcp__idx__idx_brand_new')).toBe('Using idx tool');
    expect(plainMcpStep('Bash')).toBeNull();
    expect(stepTitleNow('Bash', { command: 'pnpm test' })).toBe('Running pnpm test');
  });
  it('never lets mcp__ into a title', () => {
    for (const name of ['mcp__a__b', 'mcp__idx__idx_chat_wait', 'mcp__my-server__do_it', 'mcp__idx__']) {
      expect(stepTitleNow(name, { x: 1 })).not.toMatch(/mcp__/);
      expect(stepTitle(name, { x: 1 })).not.toMatch(/mcp__/);
    }
  });
});

describe('IDX-1627 a job is never named by a word of its output', () => {
  const none = (): unknown => undefined;
  it('"done" is not a name', () => {
    expect(jobTitleFrom({ description: 'done', summary: 'FAIL src/x.test.ts' }, none)).toBe('Background task');
  });
  it('the agent\'s own sentence wins, then the command\'s first words', () => {
    expect(jobTitleFrom({ toolUseId: 't1', description: 'done' }, () => ({ description: 'Run the footer tests', command: 'pnpm test footer' }))).toBe('Run the footer tests');
    expect(jobTitleFrom({ toolUseId: 't1', description: 'done' }, () => ({ command: 'python3 /x/pull2.py --all' }))).toBe('pull2 · all');
  });
});
