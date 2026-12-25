import { describe, expect, it } from 'vitest';
import { commandTitle, meaningfulSteps } from './commandTitle';
import { commandHint } from './stepResult';

describe('ticket 1656 commandTitle: a plain name from the whole command, never only its first word', () => {
  it('skips setup in front and names what the command does', () => {
    expect(commandTitle('cd /tmp && curl -sL https://example.com/dl/opencode.zip -o opencode.zip && unzip -o opencode.zip')).toBe('Downloaded opencode.zip, unzipped opencode.zip');
    expect(commandTitle('cd /repo && pnpm test')).toBe('Ran pnpm test');
    expect(commandTitle('cd /x && python3 build.py --fast')).toBe('Ran build.py'); // ticket 1895: a script is named by its file
  });
  it('skips env assignments, sudo, time and set -e', () => {
    expect(commandTitle('set -e\nFOO=1 sudo -E git status')).toBe('Ran git status');
    expect(commandTitle('time pnpm run build:all')).toBe('Ran pnpm build:all');
  });
  it('uses the host when a download has no file name, and the archive for tar', () => {
    expect(commandTitle('curl https://example.com/')).toBe('Downloaded example.com');
    expect(commandTitle('tar -xzf /tmp/x/pack.tar.gz -C /opt')).toBe('Extracted pack.tar.gz');
  });
  it('names at most two steps, then an ellipsis', () => {
    expect(commandTitle('git status && git diff && git log')).toBe('Ran git status, git diff, …');
  });
  it('a shell variable is never a target; a command that is only setup has no name', () => {
    expect(commandTitle('node $SCRIPT')).toBe('Ran a Node script');
    expect(commandTitle('cd /tmp')).toBeNull();
    expect(commandTitle('cd /tmp && export A=1')).toBeNull();
    expect(meaningfulSteps('# note\ncd /x\nls -la')).toEqual([['ls', '-la']]);
  });
  it('the quiet hint skips setup too', () => {
    expect(commandHint('cd /tmp && curl -sL https://x')).toBe('curl');
    expect(commandHint('cd /tmp')).toBe('');
  });
});
