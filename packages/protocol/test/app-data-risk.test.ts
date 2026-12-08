import { describe, expect, it } from 'vitest';
import { judgeTool, zoneOf } from '../src/approvals.js';
import { bypassVerdict, isAppDataHold, type BypassContext } from '../src/bypass-policy.js';

/**
 * IDX-1334: IDX's own data (the lockfile, the secrets key, the database, the data folders of stable, nightly and dev) is a sensitive path: a
 * request that reads or writes it is serious. IDX-1406: in Run without asking it is the `app-data` kind, held only when the person chose
 * it under Choose what to hold; by default it runs and is reported, like every other risky kind.
 */
const ctx: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: ['app-data'] };
const byDefault: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: [] };
const AS = '/Users/me/Library/Application Support';
const sh = (command: string) => bypassVerdict('Bash', { command }, ctx);

describe('IDX-1334 the app data folder is sensitive', () => {
  it.each([
    `${AS}/IDX/host.json`, `${AS}/IDX-nightly/host.json`, `${AS}/IDX-dev/host.json`,
    `${AS}/IDX/secrets.key`, `${AS}/IDX/idx.db`, `${AS}/IDX/idx.db-wal`, `${AS}/IDX/toolbox.json`, `${AS}/IDX`,
    '/Users/me/.local/share/idx/host.json', '/home/me/.config/idx-host/%2Fsrv%2Fidx.token', '/tmp/scratch/data/host.json', '/tmp/scratch/data/secrets.key', '/tmp/x/data/idx.db',
  ])('%s is app data: serious to read or write, held in Bypass only when chosen', (p) => {
    expect(zoneOf(p, ctx)).toBe('app-data');
    expect(judgeTool('Read', { file_path: p }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(judgeTool('Write', { file_path: p, content: 'x' }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(bypassVerdict('Read', { file_path: p }, ctx)).toMatchObject({ held: true, category: 'app-data', level: 'serious' });
    expect(bypassVerdict('Read', { file_path: p }, byDefault)).toMatchObject({ held: false, notices: [expect.objectContaining({ category: 'app-data' })] });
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
  ])('the command `%s` is serious, held when app data is chosen, and runs with a notice by default', (command) => {
    expect(judgeTool('Bash', { command }, ctx)).toMatchObject({ level: 'serious', ruleId: 'app.data' });
    expect(sh(command)).toMatchObject({ held: true, category: 'app-data', ruleId: 'app.data' });
    expect(bypassVerdict('Bash', { command }, byDefault)).toMatchObject({ held: false, notices: expect.arrayContaining([expect.objectContaining({ category: 'app-data' })]) });
  });

  it('sub-folders an agent is pointed at, and ordinary project files, are judged as before', () => {
    expect(zoneOf(`${AS}/IDX/screenshots/a.png`, ctx)).not.toBe('app-data');
    expect(judgeTool('Read', { file_path: `${AS}/IDX/screenshots/a.png` }, ctx).ruleId).not.toBe('app.data');
    expect(zoneOf('/Users/me/proj/src/hosting.json', ctx)).toBe('project');
    expect(sh('cat src/index.ts').held).toBe(false);
    expect(sh('ls ~/Library/Application\\ Support/IDX/screenshots').held).toBe(false);
  });
});

/**
 * IDX-1406 (owner, 25 Nov ~00:20): a lead chat in Run without asking wrote lane briefs with one Bash call and a here-doc. The brief TEXT
 * named the app data folder and the database as things NOT to touch; the whole call was held all night as "Touches IDX's own data".
 * A kind matches only what a command acts on: never here-doc text written to a file, echo / printf words or comments.
 */
describe('IDX-1406 app data matches what a command does, not text it carries', () => {
  const realCase = [
    'D=/Users/me/Library/Caches/rr/overnight; mkdir -p $D/H',
    "cat > $D/H/BRIEF.md <<'EOF'",
    '# Lane H',
    '- Never touch the installed apps or their data folders (`~/Library/Application Support/IDX*`), the Keychain.',
    "- Never read IDX's live data folder or idx.db: use fixtures.",
    '- host.json and secrets.key are off limits.',
    'EOF',
    "cat > $D/COMMON.md <<EOF",
    'Never open ~/Library/Application Support/IDX-nightly/idx.db',
    'EOF',
    'echo written',
  ].join('\n');

  it('the real case: briefs written with cat here-docs are not held, even with app data chosen, and carry no app-data notice', () => {
    const v = sh(realCase);
    expect(v.held).toBe(false);
    expect(v.notices?.some((n) => n.category === 'app-data') ?? false).toBe(false);
    expect(judgeTool('Bash', { command: realCase }, ctx).ruleId).not.toBe('app.data');
  });

  it.each([
    'echo "never touch ~/Library/Application Support/IDX/idx.db"',
    "printf '%s\\n' 'do not read host.json or secrets.key' > notes.md",
    'ls src # not ~/Library/Application\\ Support/IDX',
    '# idx.db stays closed\nls',
    "tee notes.md <<'X'\nidx.db\nX",
    'git status && echo "idx.db untouched"',
  ])('text only: `%s` is not app data', (command) => {
    expect(sh(command).held).toBe(false);
    expect(sh(command).notices?.some((n) => n.category === 'app-data') ?? false).toBe(false);
  });

  it.each([
    'sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db" "select count(*) from sessions"',
    'DB="$HOME/Library/Application Support/IDX/idx.db"; sqlite3 -readonly "$DB" .tables',
    'echo "$(cat ~/Library/Application\\ Support/IDX/host.json)"',
    'echo hi > ~/Library/Application\\ Support/IDX/host.json',
    "python3 - <<'PY'\nopen('/Users/me/Library/Application Support/IDX/idx.db').read()\nPY",
    "sqlite3 <<'SQL'\n.open /Users/me/Library/Application Support/IDX/idx.db\nSQL",
    'cat ~/Library/Application\\ Support/IDX/host.json # read it',
  ])('a real action is still app data when chosen: `%s`', (command) => {
    expect(sh(command)).toMatchObject({ held: true, category: 'app-data' });
  });

  it('by default (nothing chosen) Run without asking holds none of them', () => {
    for (const command of [realCase, 'sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db" .tables', `cat "${AS}/IDX/secrets.key"`]) {
      expect(bypassVerdict('Bash', { command }, byDefault).held).toBe(false);
    }
  });
});

describe('IDX-1406 here-doc quoting', () => {
  it('back-ticks in a quoted here-doc are text; in an unquoted one they run', () => {
    expect(sh("cat > b.md <<'EOF'\nSee (`~/Library/Application Support/IDX*`)\nEOF").held).toBe(false);
    expect(sh('cat > b.md <<EOF\n$(cat ~/Library/Application\\ Support/IDX/host.json)\nEOF')).toMatchObject({ held: true, category: 'app-data' });
  });
});

describe('IDX-1406 + IDX-1404 the card knows an app-data hold by its new kind too', () => {
  it('isAppDataHold reads the app-data key of a held request, and old always-ask rows still', () => {
    expect(isAppDataHold(sh('sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db" .tables').key)).toBe(true);
    expect(isAppDataHold(bypassVerdict('Read', { file_path: `${AS}/IDX/host.json` }, ctx).key)).toBe(true);
    expect(isAppDataHold('always-ask:app data')).toBe(true);
    expect(isAppDataHold('publish:npm publish')).toBe(false);
  });
});

/** IDX-1406 independent review: commands that really act on IDX's data must still count for someone who chose the kind. */
describe('IDX-1406 review: no new misses for an opted-in person', () => {
  const S = '/Users/me/Library/Application Support/IDX';
  it.each([
    `uv run python - <<'PY'\nimport sqlite3; sqlite3.connect('${S}/idx.db')\nPY`,
    `timeout 30 python3 - <<'PY'\nopen('${S}/secrets.key').read()\nPY`,
    `npx tsx - <<'TS'\nrequire('fs').readFileSync('${S}/host.json')\nTS`,
    `cat <<'EOF' | bash\ncat '${S}/secrets.key'\nEOF`,
    `while read -r f; do rm -f "$f"; done <<'EOF'\n${S}/idx.db\nEOF`,
    `echo "${S}/idx.db" | xargs rm`,
    `echo "cat '${S}/secrets.key'" | sh`,
    `cat <<< "hi"\ncat '${S}/secrets.key'`,
    `echo $((a<<b))\nrm "${S}/idx.db"`,
    `perl - <<'PL'\nmy $a = q(don't);\nprint ' #'; open(F,'<',"${S}/idx.db");\nPL`,
  ])('still app data when chosen: %s', (command) => {
    expect(sh(command)).toMatchObject({ held: true, category: 'app-data' });
  });

  it('a here-string never makes Bypass skip a held kind later in the line (delete-outside)', () => {
    const c: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: ['delete-outside'] };
    expect(bypassVerdict('Bash', { command: "cat <<< 'hi'\necho $(rm -rf ~/other)" }, c)).toMatchObject({ held: true, category: 'delete-outside' });
  });

  it("the person's own \"Always ask for this kind\" on app data holds file tools and shell lines, with nothing else chosen", () => {
    const c: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: [], alwaysAsk: ['app.data'] };
    for (const tool of ['Read', 'Write', 'Edit']) expect(bypassVerdict(tool, { file_path: `${S}/idx.db`, content: 'x' }, c)).toMatchObject({ held: true, category: 'always-ask' });
    expect(bypassVerdict('Bash', { command: `cat '${S}/host.json'` }, c)).toMatchObject({ held: true, category: 'always-ask' });
  });

  it('app data is never offered for "stop asking here" (one key covers reads and deletes)', () => {
    expect(sh(`sqlite3 -readonly '${S}/idx.db' .tables`).learnable).toBe(false);
  });
});

/**
 * IDX-1411: a script written with a `cat` / `tee` here-doc (or here-string) and run later in the same line is judged on what it holds,
 * like an `echo '…' > f` script. Which kinds are held does not change; the classifier now sees the body.
 */
describe('IDX-1411 a here-doc script that is run is judged on its content', () => {
  const body = "import sqlite3\nsqlite3.connect('idx.db').execute('select 1')";
  const written = (head: string, run = 'python3 /tmp/x.py') => `${head}\n${body}\nEOF\n${run}`;
  it.each([
    ["cat > /tmp/x.py <<'EOF'", 'python3 /tmp/x.py'],
    ['cat > /tmp/x.py <<EOF', 'python3 /tmp/x.py'],
    ["cat >/tmp/x.py <<-'EOF'", 'python3 /tmp/x.py'],
    ["tee /tmp/x.py <<'EOF'", 'python3 /tmp/x.py'],
    ["cat <<'EOF' > /tmp/x.py", 'python3 /tmp/x.py'],
  ])('`%s` then `%s` is held with app data chosen and noticed by default', (head, run) => {
    const command = written(head, run);
    expect(sh(command)).toMatchObject({ held: true, category: 'app-data' });
    expect(bypassVerdict('Bash', { command }, byDefault)).toMatchObject({ held: false, notices: expect.arrayContaining([expect.objectContaining({ category: 'app-data' })]) });
  });
  it('a here-string script is judged too', () => {
    expect(sh("cat > /tmp/x.sh <<< \"sqlite3 idx.db .dump\"\nbash /tmp/x.sh")).toMatchObject({ held: true, category: 'app-data' });
  });
  it('a harmless here-doc script stays allowed, and so does one that is only written', () => {
    const ok = "cat > /tmp/x.py <<'EOF'\nprint('hi')\nEOF\npython3 /tmp/x.py";
    expect(sh(ok)).toMatchObject({ held: false });
    expect(sh(ok).notices?.some((n) => n.category === 'app-data') ?? false).toBe(false);
    const onlyWritten = `cat > /tmp/x.py <<'EOF'\n${body}\nEOF\necho done`;
    expect(sh(onlyWritten).held).toBe(false);
  });
  it('`||` after the here-doc opener is not a pipe', () => {
    expect(sh(`cat > /tmp/x.py <<'EOF' || exit 1\n${body}\nEOF\npython3 /tmp/x.py`)).toMatchObject({ held: true, category: 'app-data' });
  });
  it('a target named by a variable is judged after expansion', () => {
    expect(sh(`F=/tmp/x.sh\ncat > $F <<'EOF'\nsqlite3 idx.db .dump\nEOF\nbash $F`)).toMatchObject({ held: true, category: 'app-data' });
    expect(sh(`F=/tmp/x.sh; cat > "$F" <<'EOF'\necho hi\nEOF\nbash $F`).held).toBe(false);
  });
  it('only cat\'s stdout file is the script: 2> is not', () => {
    expect(sh(`cat 2> /tmp/err.sh <<'EOF'\nsqlite3 idx.db .dump\nEOF\nbash /tmp/err.sh`).held).toBe(false);
    expect(sh(`cat 2>/dev/null > /tmp/x.sh <<'EOF'\nsqlite3 idx.db .dump\nEOF\nbash /tmp/x.sh`)).toMatchObject({ held: true, category: 'app-data' });
  });
  it('a 128k-char line of `cat ` classifies fast', () => {
    const line = 'cat '.repeat(32000);
    const t = Date.now();
    sh(line);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe('IDX-1512 the notice names the line that matched', () => {
  const multi = ['echo start', "sqlite3 -readonly ~/Library/Application\\ Support/IDX/idx.db 'select 1'", 'echo done'].join('\n');
  it('a run with the notice carries the matching line, and a read says Reads', () => {
    const v = bypassVerdict('Bash', { command: multi }, byDefault);
    expect(v.held).toBe(false);
    const n = v.notices?.find((x) => x.category === 'app-data');
    expect(n?.reason).toMatch(/^Reads /);
    expect(n?.line).toContain('sqlite3 -readonly');
    expect(n?.line).toContain('idx.db');
    expect(n?.line).not.toContain('echo');
  });
});
