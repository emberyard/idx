import { describe, expect, it } from 'vitest';
import { chatIdIn, classify, lastStatusLine, parseLsofCwd, parseScan, pickChatPrograms, programCounts, programRuns, programState } from '../src/chat-agents.js';
import { CHAT_AGENTS } from '../src/config-chat-agents.js';

/*
 * IDX-1399. The shapes are copied from real `ps` output on macOS (25 Nov 2026) for fake workers started in a scratch folder with a FAKE
 * chat id: `ps -ww -o pid=,ppid=,etime=,pcpu=,command=` and `ps -E -ww -o pid=,command=` (environment appended after the arguments).
 * Never the owner's processes. A system binary (`/bin/sleep`, `/bin/zsh`) gets no environment from `ps -E`.
 */
const LEAD = 'f-chat-lead-0001';
const OTHER = 'f-chat-other-0002';
const HOST = 500;
const CLI = 600;

const plain = [
  `  ${HOST}     1 01:02:03   0.5 /Applications/IDX Dev.app/Contents/MacOS/IDX Dev --host`,
  `  ${CLI}   ${HOST}    31:00   2.0 /Users/me/.local/bin/claude --output-format stream-json --resume abc`,
  // The chat's own tool child: under its CLI, carries the id, must be skipped.
  `  601   ${CLI}    00:10   0.0 node /tmp/tool.js`,
  // A detached lane: re-parented to launchd, carries the lead's id. Its own children are not listed separately.
  `  700     1    30:50   1.0 /Users/me/.local/bin/claude -p You are lane W. Read /Users/me/research/W/BRIEF.md and do the work --model opus --dangerously-skip-permissions --output-format stream-json`,
  `  701   700    00:05   0.0 node /Users/me/wt/node_modules/.bin/vitest run`,
  // A detached node job of the same chat.
  `  710     1    05:00   0.0 node /Users/me/scratch/writer.mjs --token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789`,
  // Another data folder's chat: never listed.
  `  720     1    05:00   0.0 /Users/me/.local/bin/claude -p other app --model sonnet`,
  // A system binary: ps -E shows no environment, so it cannot be told apart (documented limit).
  `  730     1    00:30   0.0 /bin/sleep 600`,
  // An argv that holds IDX_CHAT_ID itself but whose environment does not: never counted.
  `  740     1    00:30   0.0 node -e x IDX_CHAT_ID=${LEAD}`,
].join('\n');

const env = (pid: number, args: string, e: string): string => `${pid} ${args}${e ? ` ${e}` : ''}`;
const withEnv = [
  env(HOST, '/Applications/IDX Dev.app/Contents/MacOS/IDX Dev --host', 'HOME=/Users/me PATH=/usr/bin'),
  env(CLI, '/Users/me/.local/bin/claude --output-format stream-json --resume abc', `IDX_CHAT_ID=${LEAD} IDX_CHAT_TOKEN=s3cr3t HOME=/Users/me`),
  env(601, 'node /tmp/tool.js', `IDX_CHAT_ID=${LEAD}`),
  env(700, '/Users/me/.local/bin/claude -p You are lane W. Read /Users/me/research/W/BRIEF.md and do the work --model opus --dangerously-skip-permissions --output-format stream-json', `OSLogRateLimit=64 IDX_CHAT_ID=${LEAD} IDX_CHAT_TOKEN=s3cr3t ANTHROPIC_API_KEY=sk-live-xyz`),
  env(701, 'node /Users/me/wt/node_modules/.bin/vitest run', `IDX_CHAT_ID=${LEAD}`),
  env(710, 'node /Users/me/scratch/writer.mjs --token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', `IDX_CHAT_ID=${LEAD}`),
  env(720, '/Users/me/.local/bin/claude -p other app --model sonnet', `IDX_CHAT_ID=${OTHER}`),
  env(730, '/bin/sleep 600', ''),
  env(740, `node -e x IDX_CHAT_ID=${LEAD}`, 'HOME=/Users/me'),
].join('\n');

const known = (id: string): boolean => id === LEAD;

describe('IDX-1399 chat programs from the process list', () => {
  const rows = parseScan(plain, withEnv);

  it('reads the chat id only from the environment part, never from the arguments', () => {
    expect(rows.find((r) => r.pid === 700)?.chatId).toBe(LEAD);
    expect(rows.find((r) => r.pid === 740)?.chatId).toBeNull();
    expect(rows.find((r) => r.pid === 730)?.chatId).toBeNull();
    // Nothing else of the environment is kept on the row.
    expect(JSON.stringify(rows)).not.toContain('s3cr3t');
    expect(JSON.stringify(rows)).not.toContain('sk-live-xyz');
  });

  it('lists the detached programs of a known chat, top level only, and skips IDX and the chat CLI with its children', () => {
    const picked = pickChatPrograms(rows, { knownChat: known, exclude: new Set([HOST, CLI]) });
    expect(picked.map((r) => r.pid)).toEqual([700, 710]);
  });

  it('never lists a chat id of another data folder, or anything when no chat is known', () => {
    expect(pickChatPrograms(rows, { knownChat: () => false, exclude: new Set() })).toEqual([]);
    expect(pickChatPrograms(rows, { knownChat: known, exclude: new Set([HOST, CLI]) }).some((r) => r.pid === 720)).toBe(false);
  });

  it('skips a job IDX already watches (it has its own row)', () => {
    expect(pickChatPrograms(rows, { knownChat: known, exclude: new Set([HOST, CLI, 710]) }).map((r) => r.pid)).toEqual([700]);
  });

  it('skips a line whose arguments changed between the two listings', () => {
    const moved = parseScan(plain, withEnv.replace('700 /Users/me/.local/bin/claude -p You', '700 /Users/me/.local/bin/claude -p Yo'));
    expect(moved.find((r) => r.pid === 700)?.chatId).toBeNull();
  });

  it('a chat id that does not look like an id is ignored', () => {
    expect(chatIdIn(`A=1 ${CHAT_AGENTS.envName}=$(rm -rf) B=2`)).toBeNull();
    expect(chatIdIn(`A=1 ${CHAT_AGENTS.envName}=abc-1 B=2`)).toBe('abc-1');
  });
});

describe('IDX-1399 what a program is', () => {
  it('names an agent CLI with its model and the first words of its prompt', () => {
    const c = classify('/Users/me/.local/bin/claude -p You are lane W. Read /Users/me/research/W/BRIEF.md and do the work --model opus --output-format stream-json', '/Users/me');
    expect(c).toMatchObject({ kind: 'agent', cli: 'claude', model: 'opus' });
    expect(c.prompt?.startsWith('You are lane W. Read ~/research/W/BRIEF.md')).toBe(true);
    expect(c.prompt!.length).toBeLessThanOrEqual(CHAT_AGENTS.promptChars + 1);
  });

  it('knows each agent CLI, also when node runs it', () => {
    expect(classify('codex exec fix the tests --model gpt').cli).toBe('codex');
    expect(classify('codex exec fix the tests').prompt).toBe('fix the tests');
    expect(classify('node /opt/lib/node_modules/@anthropic-ai/claude-code/cli.js -p hi').cli).toBe('claude');
    expect(classify('/usr/local/bin/gemini -m gemini-x -p review it').model).toBe('gemini-x');
    expect(classify('cursor-agent -p go').cli).toBe('cursor');
    for (const n of ['grok', 'kimi', 'opencode']) expect(classify(`/x/${n} --prompt=hello there`).cli).toBe(n);
  });

  it('a job shows its command with secrets redacted and the home folder as ~', () => {
    const c = classify('node /Users/me/scratch/writer.mjs --token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 API_KEY=abcd1234efgh', '/Users/me');
    expect(c.kind).toBe('job');
    expect(c.program).toContain('node ~/scratch/writer.mjs');
    expect(c.program).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(c.program).not.toContain('abcd1234efgh');
    expect(c.program.length).toBeLessThanOrEqual(CHAT_AGENTS.commandChars + 1);
  });

  it('a prompt that holds a key is redacted', () => {
    const c = classify('claude -p use key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA now');
    expect(c.prompt).not.toContain('AAAAAAAAAAAAAAAAAAAA');
  });
});

describe('IDX-1399 status and state', () => {
  const now = 10_000_000;
  it('the last non-empty line of STATUS.log; DONE means finished even while the process still runs', () => {
    expect(lastStatusLine('08:10 start\n08:20 tests green\n\n')).toBe('08:20 tests green');
    expect(lastStatusLine('')).toBeNull();
    expect(programState({ alive: true, statusLine: 'DONE', statusAt: now }, now).state).toBe('finished');
    expect(programState({ alive: false, statusLine: 'done', statusAt: now }, now).state).toBe('finished');
  });
  it('gone without DONE = ended; not written for a while = quiet; else working', () => {
    expect(programState({ alive: false, statusLine: 'half way' }, now).state).toBe('ended');
    expect(programState({ alive: true, statusLine: 'x', statusAt: now - CHAT_AGENTS.quietAfterMs - 1 }, now)).toEqual({ state: 'quiet', quietMs: CHAT_AGENTS.quietAfterMs + 1 });
    expect(programState({ alive: true, statusLine: 'x', statusAt: now - 1000 }, now).state).toBe('working');
    expect(programState({ alive: true }, now).state).toBe('working');
    expect(programRuns('quiet') && programRuns('working') && !programRuns('ended') && !programRuns('finished')).toBe(true);
  });
  it('an agent CLI or a job with a STATUS.log counts as the chat working; a bare job (a daemon that inherited the id) does not', () => {
    expect(programCounts({ kind: 'agent' })).toBe(true);
    expect(programCounts({ kind: 'job', statusPath: '/x/STATUS.log' })).toBe(true);
    expect(programCounts({ kind: 'job' })).toBe(false);
  });
  it('reads lsof cwd lines', () => {
    expect([...parseLsofCwd('p700\nfcwd\nn/tmp/a\np710\nfcwd\nn/tmp/b c\n')]).toEqual([[700, '/tmp/a'], [710, '/tmp/b c']]);
  });
});
