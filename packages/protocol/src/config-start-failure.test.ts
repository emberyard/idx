import { describe, expect, it } from 'vitest';
import { classifyStartFailure, describeStartProblem, START_FAILURE } from './config-start-failure.js';

describe('ticket 531: classifyStartFailure (one table, every fault the fake CLIs inject)', () => {
  const cases: [string, string][] = [
    ['Cursor listed no models for this account. Check that it is signed in (run `cursor-agent models` in a terminal), then try again.', 'no-model'],
    ['Cursor listed no included model (Grok or Composer) for this account. Pick one in the model menu first; IDX will not start a billed model on its own.', 'no-model'],
    ['spawn /nope/cursor-agent ENOENT', 'cli-missing'],
    ['Cursor CLI is not installed.', 'cli-missing'],
    ['Not signed in. Run `cursor-agent login` in a terminal.', 'not-signed-in'],
    ['Workspace trust was declined; the CLI quit.', 'trust'],
    ['spawn EBADF', 'resume-failed'],
    ['posix_spawnp failed: spawn error', 'resume-failed'],
    ['Session ID abc is already in use', 'resume-failed'],
    ['the CLI exited with code 2', 'exited'],
    ['something nobody planned for', 'unknown'],
    ['Grok did not answer within 15 seconds, so IDX stopped it.', 'hung'],
    ['Grok printed something IDX could not read: "not found: segfault"', 'garbage'],
    ['Claude closed right away without printing anything.', 'silent-exit'],
  ];
  for (const [msg, kind] of cases) it(`${kind}: ${msg.slice(0, 40)}`, () => expect(classifyStartFailure(msg)).toBe(kind));

  it('every kind has a title, a reason and a fix flag, and the exits are in the fixed order', () => {
    for (const k of Object.keys(START_FAILURE.kinds) as (keyof typeof START_FAILURE.kinds)[]) {
      expect(START_FAILURE.kinds[k].title.length).toBeGreaterThan(3);
      expect(START_FAILURE.kinds[k].reason.length).toBeGreaterThan(10);
    }
    expect([...START_FAILURE.exits]).toEqual(['retry', 'fix', 'switch', 'cli', 'back', 'copy']);
  });
  it('the New chat line names both CLIs', () => {
    expect(START_FAILURE.copy.newChatNote('Cursor', 'Claude')).toMatch(/Cursor.*Claude/);
  });
  it('IDX-551: the plain sentence leads, the last lines follow, and it classifies back to its own kind', () => {
    const g = describeStartProblem({ cli: 'Grok', kind: 'garbage', lines: ['Welcome to Grok!!', 'v9 loading...'] });
    expect(g.split('\n')[0]).toBe('Grok printed something IDX could not read: "Welcome to Grok!!"');
    expect(g).toMatch(/Last lines from Grok:\n  Welcome to Grok!!\n  v9 loading\.\.\./);
    expect(classifyStartFailure(g)).toBe('garbage');
    expect(classifyStartFailure(describeStartProblem({ cli: 'Claude', kind: 'hung', seconds: 15 }))).toBe('hung');
    expect(describeStartProblem({ cli: 'Claude', kind: 'silent-exit' })).toBe('Claude closed right away without printing anything.');
  });
});
