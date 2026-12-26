import { describe, expect, it } from 'vitest';
import { judgeContextFromWire } from '../src/approvals.js';
import { requestReason } from '../src/approval-tier.js';
import { commandTitle, titleInPlace } from '../src/command-title.js';

const ctx = judgeContextFromWire('/Users/r/harbor-api', '/Users/r');
const title = (command: string, place: string | null = 'harbor-api') => titleInPlace(commandTitle(command, ctx), command, place, ctx);

describe('ticket 2018: a request title says what runs and where', () => {
  it('names the project for work inside it', () => {
    expect(title('npm run lint -- --max-warnings=0')).toBe('Run the linter in harbor-api');
    expect(title('node scripts/recompress.mjs --all --out public/uploads')).toBe('Run the recompress.mjs script in harbor-api');
    expect(title('node ../other/x.mjs')).toBe('Run the x.mjs script');
    expect(title('pnpm test && pnpm build')).toMatch(/ in harbor-api$/);
  });
  it('never guesses a place for a line that may act elsewhere', () => {
    for (const c of ['cd /tmp/x && npm test', 'git -C ../other status', 'cat ~/notes.txt', 'rm -rf /Users/r/other/dist', 'echo hi > /etc/hosts', 'aws s3 ls', 'npm install -g typescript'])
      expect(title(c), c).not.toMatch(/harbor-api/);
    expect(title('npm test', null)).toBe('Run tests');
  });
  it('adds no place to a title it does not know to stay in the folder', () => {
    for (const c of [
      'psql postgres://prod-db/x -c "drop table u"', 'redis-cli -h prod flushall', 'mysql -h prod -e "select 1"', 'supabase db reset --linked',
      'gh pr merge 5 -R other/repo', 'crontab -r', 'defaults write -g KeyRepeat 1', 'launchctl unload x', 'brew install jq',
      'git config --global user.name x', 'git push origin main', 'npm test && redis-cli -h prod flushall', 'cat list.txt | xargs rm',
    ])
      expect(title(c), c).not.toMatch(/harbor-api/);
    for (const c of ['pnpm test', 'rm -rf dist', 'git status', 'npm test | tail -5']) expect(title(c), c).toMatch(/ in harbor-api/);
  });
  it('drops a judge sentence that only repeats the command', () => {
    expect(requestReason({ tool: 'Bash', input: { command: 'npm run lint' }, risk: { level: 'safe', reason: 'npm run' } })).toBeNull();
    expect(requestReason({ tool: 'Bash', input: { command: 'rm -rf dist' }, risk: { level: 'caution', reason: 'Deletes files' } })).not.toBeNull();
  });
});
