import { describe, expect, it } from 'vitest';
import { judgeTool, zoneOf } from '../src/approvals.js';
import { bypassVerdict, type BypassContext } from '../src/bypass-policy.js';

/**
 * IDX-1334: IDX's own data (the lockfile, the secrets key, the database, the data folders of stable, nightly and dev) is a sensitive path: a
 * request that reads or writes it is serious, and Run without asking always holds it, even with no kind set to hold.
 */
const ctx: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: [] };
const AS = '/Users/me/Library/Application Support';
const sh = (command: string) => bypassVerdict('Bash', { command }, ctx);

describe('IDX-1334 the app data folder is sensitive', () => {
  it.each([
    `${AS}/IDX/host.json`, `${AS}/IDX-nightly/host.json`, `${AS}/IDX-dev/host.json`,
    `${AS}/IDX/secrets.key`, `${AS}/IDX/idx.db`, `${AS}/IDX/idx.db-wal`, `${AS}/IDX/toolbox.json`, `${AS}/IDX`,
    '/Users/me/.local/share/idx/host.json', '/home/me/.config/idx-host/%2Fsrv%2Fidx.token', '/tmp/scratch/data/host.json', '/tmp/scratch/data/secrets.key', '/tmp/x/data/idx.db',
  ])('%s is app data: serious to read or write, and always held in Bypass', (p) => {
    expect(zoneOf(p, ctx)).toBe('app-data');
    expect(judgeTool('Read', { file_path: p }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(judgeTool('Write', { file_path: p, content: 'x' }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(bypassVerdict('Read', { file_path: p }, ctx)).toMatchObject({ held: true, category: 'always-ask', level: 'serious' });
  });

  it.each([
    `cat ${AS.replace(/ /g, '\\ ')}/IDX/host.json`,
    `cat "${AS}/IDX/host.json"`,
    'cat ~/Library/Application\\ Support/IDX-nightly/host.json',
    'sqlite3 "$HOME/Library/Application Support/IDX/idx.db" .dump',
    'TOKEN=$(jq -r .token "$HOME/Library/Application Support/IDX/host.json") && echo ok',
    'grep -r token ~/Library/Application\\ Support/IDX/',
    'ls ~/Library/Application\\ Support/IDX',
    'node -e "require(\'fs\').readFileSync(process.env.D + \'/host.json\')"',
    'cp /tmp/s/data/secrets.key /tmp/k',
    'cat ~/.config/idx-host/%2Fsrv%2Fidx.token',
    'ls ~/.config/idx-host',
    'python3 -c "open(\'idx.db\').read()"',
  ])('the command `%s` is serious and always held in Bypass', (command) => {
    expect(judgeTool('Bash', { command }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(sh(command)).toMatchObject({ held: true, category: 'always-ask', ruleId: 'app.data' });
  });

  it('sub-folders an agent is pointed at, and ordinary project files, are judged as before', () => {
    expect(zoneOf(`${AS}/IDX/screenshots/a.png`, ctx)).not.toBe('app-data');
    expect(judgeTool('Read', { file_path: `${AS}/IDX/screenshots/a.png` }, ctx).ruleId).not.toBe('app.data');
    expect(zoneOf('/Users/me/proj/src/hosting.json', ctx)).toBe('project');
    expect(sh('cat src/index.ts').held).toBe(false);
    expect(sh('ls ~/Library/Application\\ Support/IDX/screenshots').held).toBe(false);
  });
});
