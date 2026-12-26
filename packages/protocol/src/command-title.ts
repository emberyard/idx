import { approvalForCommand, splitCommand, sqliteReadsOnly, zoneOf, type JudgeContext, type Segment } from './approvals.js';
import { APPROVALS } from './config.js';
import { APPROVAL_CARD } from './config-approval-card.js';
import { cloudAction, splitSteps } from './command-steps.js';

/**
 * ticket 1259: the approval card's title, one plain line that says the thing ("Run tests", "Delete build folders"). Shared by the desktop
 * card, the phone web card and the iPhone card, so the three say the same words. A chained command is named by its riskiest step,
 * with "and N more steps". Unknown commands fall back to "Run a shell command". Never the agent's name: that is the small line above.
 */
const T = APPROVAL_CARD.copy.titles;
const RANK = { safe: 0, caution: 1, serious: 2 } as const;
const PACKAGERS = ['npm', 'pnpm', 'yarn', 'bun'];
const TEST_WORDS = /^(test|tests|e2e|spec|vitest|jest|pytest|mocha|ava|playwright|cypress)(:|$)/;
const LINT_WORDS = /^(lint|eslint|biome|oxlint|ruff|clippy|stylelint|flake8|pylint)(:|$)/;
const FORMAT_WORDS = /^(prettier|format|fmt|black|isort|rustfmt)(:|$)/;
const TYPE_WORDS = /^(typecheck|types|tsc|mypy|pyright|check-types|vet)(:|$)/;
const BUILD_WORDS = /^(build|compile|bundle|assemble|package)(:|$)/;
const DEV_WORDS = /^(dev|start|serve|preview|watch)(:|$)/;
const SHIP_WORDS = /deploy|publish|release|ship|prod/i;
const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const base = (w: string): string => w.split('/').pop() ?? w;

function positional(words: string[], from: number, valueFlags: readonly string[] = []): string[] {
  const out: string[] = [];
  for (let i = from; i < words.length; i++) {
    const w = words[i]!;
    if (valueFlags.includes(w)) { i++; continue; }
    if (!isFlag(w)) out.push(w);
  }
  return out;
}

/** ticket 2023: "Deploy to staging", only when the line names a known place (`--env staging`, `--prod`, `deploy:staging`). Never guessed. */
function deployTitle(words: readonly string[], script = ''): string {
  const flag = words.findIndex((w) => /^--(env|environment|stage)(=|$)/.test(w));
  const named = flag >= 0 ? (words[flag]!.includes('=') ? words[flag]!.slice(words[flag]!.indexOf('=') + 1) : words[flag + 1] ?? '')
    : words.includes('--prod') || words.includes('--production') ? 'production' : /^deploy:([\w-]+)$/.exec(script)?.[1] ?? '';
  return (APPROVAL_CARD.deployPlaces as readonly string[]).includes(named) ? T.deployTo(named === 'prod' ? 'production' : named) : T.deploy;
}

const RUNNERS = ['node', 'python', 'python3', 'ruby', 'deno', 'bash', 'sh', 'zsh', 'perl', 'php', 'tsx'];
const SCRIPT_FILE = /^[\w.@+-]+\.(?:[cm]?[jt]sx?|py|rb|pl|php|sh|bash|zsh)$/;
/** Switches of a runner that take no value and run nothing, so the word after them is the script. Any other switch leaves the script unnamed. */
const RUNNER_SWITCHES = ['-u', '-x', '--watch', '--no-warnings', '--enable-source-maps', '--experimental-strip-types'];

/** ticket 2032: the file a line runs (`node scripts/recompress.mjs --all`), or null when it is not plain which word that is. */
function scriptFile(words: readonly string[]): string | null {
  const own = words[0]!.startsWith('./') ? words[0]! : RUNNERS.includes(base(words[0]!)) ? words.slice(1).find((w) => !RUNNER_SWITCHES.includes(w)) : undefined;
  // A switch may carry a path of its own (`--require=./log.js`, `-r./log.js`): that is not the script.
  const file = own === undefined || own.startsWith('-') ? '' : base(own);
  return SCRIPT_FILE.test(file) && file.length <= APPROVAL_CARD.titleMaxChars ? file : null;
}

/** ticket 2032: the one branch a forced push names, or null: with no branch, or with several, none is guessed. */
function pushedBranch(words: readonly string[]): string | null {
  if (words.some((w) => ['--mirror', '--prune', '--all', '--branches', '--tags', '--follow-tags', '-d', '--delete'].includes(w))) return null;
  const [, ref, ...more] = positional([...words], words.indexOf('push') + 1, ['-o', '--push-option', '--receive-pack', '--exec', '--repo']);
  if (ref === undefined || more.length > 0) return null;
  const [from, to] = ref.replace(/^\+/, '').split(':');
  const branch = (to ?? from ?? '').replace(/^refs\/heads\//, '');
  return from !== '' && branch !== 'HEAD' && /^[\w./-]+$/.test(branch) && !branch.startsWith('refs/') ? branch : null;
}

/** What a tool or script name is for, or null. */
function purposeOf(name: string): string | null {
  const n = base(name).toLowerCase();
  if (TEST_WORDS.test(n)) return T.tests;
  if (LINT_WORDS.test(n)) return T.lint;
  if (FORMAT_WORDS.test(n)) return T.format;
  if (TYPE_WORDS.test(n)) return T.types;
  if (BUILD_WORDS.test(n)) return T.build;
  if (DEV_WORDS.test(n)) return T.dev;
  return null;
}

function segmentTitle(seg: Segment, ctx: JudgeContext | null): string {
  let words = [...seg.words];
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words.shift();
  if (words[0] === 'sudo' || words[0] === 'doas') return T.sudo;
  while (words.length > 0 && ['env', 'time', 'nohup', 'command', 'exec', 'nice', 'caffeinate', 'timeout'].includes(words[0]!)) {
    words.shift();
    while (words.length > 0 && (isFlag(words[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!) || /^\d+[smh]?$/.test(words[0]!))) words.shift();
  }
  if (words.length === 0) return seg.words.includes('env') ? T.printSecret : T.command;
  const cmd = base(words[0]!);
  const pos = positional(words, 1);
  const sub = pos[0] ?? '';
  if (words.slice(1).length > 0 && words.slice(1).every((w) => ['--version', '-v', '-V', 'version', '--help', '-h', 'help'].includes(w))) return T.setup;
  // A write through `>` changes a file, whatever printed the text.
  if (seg.redirects.some((r) => r !== '/dev/null' && !r.startsWith('&') && !r.startsWith('/dev/'))) return T.write;
  if (cmd === 'printenv' && pos.length === 0) return T.printSecret;
  const cloud = cloudAction(words);
  if (cloud) return cloud.verb === 'read' ? T.cloudRead(cloud.provider) : cloud.verb === 'delete' ? T.cloudDelete(cloud.provider) : T.cloud(cloud.provider);
  if (['kill', 'pkill', 'killall'].includes(cmd)) return T.stop;
  // IDX-1404: `sqlite3 -readonly db "select …"` reads a database; any other sqlite3 call may change it.
  if (cmd === 'sqlite3') return sqliteReadsOnly(words) ? T.readDatabase : T.database;
  if (PACKAGERS.includes(cmd)) {
    const p = positional(words, 1, APPROVALS.packagerValueFlags);
    const s0 = p[0] ?? '';
    if (p.includes('publish')) return T.publish;
    if (['token', 'owner', 'access', 'adduser', 'login', 'logout'].includes(s0)) return T.account(cmd);
    if (s0 === 'whoami') return T.accountRead(cmd);
    if (['remove', 'rm', 'uninstall', 'un'].includes(s0)) return T.uninstall;
    if ((APPROVALS.installSubcommands as readonly string[]).includes(s0) || s0 === '') return words.includes('-g') || words.includes('--global') || p[0] === 'global' ? T.globalInstall : T.install;
    if (s0 === 'exec' || s0 === 'dlx' || s0 === 'x') return purposeOf(p[1] ?? '') ?? T.program;
    const script = s0 === 'run' || s0 === 'run-script' ? (p[1] ?? '') : s0;
    if (SHIP_WORDS.test(script)) return /deploy/i.test(script) ? deployTitle(words, script) : /publish/i.test(script) ? T.publish : T.release;
    return purposeOf(script) ?? T.script(script);
  }
  if (['pip', 'pip3', 'uv', 'poetry', 'gem', 'bundle'].includes(cmd) && ['install', 'add', 'sync'].includes(sub)) return T.install;
  if (cmd === 'npx' || cmd === 'pnpx' || cmd === 'bunx') return purposeOf(pos[0] ?? '') ?? T.program;
  if ((cmd === 'python' || cmd === 'python3') && words[1] === '-m') return purposeOf(words[2] ?? '') ?? T.program;
  if (['cargo', 'go', 'swift', 'make', 'gradle', 'gradlew', 'mvn', 'mvnw', 'turbo', 'nx', 'xcodebuild', 'dotnet'].includes(cmd)) {
    if (cmd === 'cargo' && sub === 'publish') return T.publish;
    if (cmd === 'cargo' && (sub === 'add' || sub === 'install')) return sub === 'install' ? T.globalInstall : T.install;
    if (cmd === 'make' && /clean|clobber|nuke/.test(sub)) return T.deleteFiles;
    const named = pos.map(purposeOf).find((x) => x !== null);
    return named ?? (cmd === 'xcodebuild' || cmd === 'make' ? T.build : T.command);
  }
  // The shell's own `test` / `[` only checks a path or a value; it is not a test runner.
  if (cmd === 'test' || cmd === '[') return T.read;
  const direct = purposeOf(cmd);
  if (direct) return direct === T.lint && sub === 'format' ? T.format : direct;
  if (cmd === 'git') {
    const g = positional(words, 1, APPROVALS.gitValueFlags);
    const gs = g[0] ?? '';
    if (gs === 'push') {
      if (!words.some((w) => w === '-f' || w.startsWith('--force') || w === '--mirror' || w.startsWith('+'))) return T.gitPush;
      const branch = pushedBranch(words);
      return branch ? T.forcePushTo(branch) : T.forcePush;
    }
    if (gs === 'reset' && words.includes('--hard')) return T.discard;
    if (gs === 'checkout' && (words.includes('--') || g.includes('.'))) return T.discard;
    if (gs === 'restore' || (gs === 'stash' && (g[1] === 'drop' || g[1] === 'clear'))) return T.discard;
    if (gs === 'clean') return T.gitClean;
    if (gs === 'branch' && words.some((w) => w === '-D' || w === '-d' || w === '--delete')) return T.deleteBranch;
    if (gs === 'rebase' || gs === 'filter-branch' || gs === 'filter-repo' || (gs === 'commit' && words.includes('--amend'))) return T.gitRewrite;
    if (gs === 'commit') return T.gitCommit;
    if (gs === 'add') return T.gitStage;
    if (gs === 'checkout' || gs === 'switch') return T.gitSwitch;
    if (gs === 'cherry-pick' || gs === 'merge' || gs === 'revert' || gs === 'apply' || gs === 'am') return T.gitApply;
    if (gs === 'pull' || gs === 'fetch' || gs === 'clone') return T.gitPull;
    return T.gitLook;
  }
  if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'unlink' || cmd === 'trash') {
    const targets = pos.map((t) => t.replace(/(.)\/+$/, '$1'));
    if (targets.some((t) => t === '.' || t === '..' || (ctx && zoneOf(t, ctx) === 'project' && `${ctx.cwd}` === (t.startsWith('/') ? t : `${ctx.cwd}/${t}`).replace(/\/\.$/, '')))) return T.deleteProject;
    const recursive = words.some((w) => w === '-r' || w === '-R' || w === '--recursive' || (/^-[a-zA-Z]+$/.test(w) && /[rR]/.test(w)));
    if (recursive && targets.length > 0 && targets.every((t) => (APPROVALS.disposableDirs as readonly string[]).includes(base(t)))) return T.deleteBuild;
    const outside = ctx ? targets.some((t) => !['project', 'scratch', 'cli-scratch'].includes(zoneOf(t, ctx))) : targets.some((t) => t.startsWith('~') || t.startsWith('$HOME') || (t.startsWith('/') && !/^\/(private\/)?tmp(\/|$)/.test(t)));
    if (outside) return T.deleteOutside;
    if (recursive) return T.deleteFolders;
    return targets.length === 1 ? T.deleteFile : T.deleteFiles;
  }
  const execd = words.findIndex((w) => ['-exec', '-execdir', '-ok', '-okdir'].includes(w));
  if (cmd === 'find' && (words.includes('-delete') || (execd >= 0 && (APPROVALS.deleteCommands as readonly string[]).includes(base(words[execd + 1] ?? ''))))) return T.deleteFiles;
  if (cmd === 'find' && execd >= 0) return T.command;
  if (cmd === 'xargs') return (APPROVALS.deleteCommands as readonly string[]).includes(base(pos.find((w) => !/^\d+$/.test(w)) ?? '')) ? T.deleteFiles : T.command;
  if (cmd === 'curl' || cmd === 'wget' || cmd === 'http' || cmd === 'httpie') {
    const sends = words.some((w) => ['-d', '--data', '--data-raw', '--data-binary', '-F', '--form', '-T', '--upload-file', '--post-data', '--post-file'].includes(w)) || words.some((w, i) => w === '-X' && /^(POST|PUT|PATCH|DELETE)$/i.test(words[i + 1] ?? ''));
    return sends ? T.send : T.fetch;
  }
  if (cmd === 'scp' || cmd === 'rsync' || cmd === 'ssh' || cmd === 'sftp') return T.send;
  if (cmd === 'docker' || cmd === 'podman') return ['ps', 'logs', 'images', 'inspect', 'stats', 'top'].includes(sub) || (sub === 'compose' && ['ps', 'logs'].includes(pos[1] ?? '')) ? T.containers : T.container;
  if (cmd === 'vercel' || cmd === 'netlify' || cmd === 'fly' || cmd === 'flyctl' || cmd === 'wrangler') return deployTitle(words);
  if (cmd === 'gh' && sub === 'release') return T.publish;
  if (cmd === 'mkdir') return T.createFolder;
  if (cmd === 'cp' || cmd === 'ditto') return T.copy;
  if (cmd === 'mv') return T.move;
  if (['touch', 'tee', 'truncate', 'chmod', 'chown', 'ln', 'install'].includes(cmd) || (cmd === 'sed' && words.includes('-i'))) return T.write;
  if (['grep', 'rg', 'ag', 'egrep', 'fgrep', 'fd', 'find', 'ack'].includes(cmd)) return T.search;
  if (['ls', 'tree', 'exa', 'eza', 'du', 'pwd'].includes(cmd)) return T.list;
  if ((APPROVALS.readCommands as readonly string[]).includes(cmd) || ['sed', 'awk', 'cut'].includes(cmd)) return T.read;
  if (RUNNERS.includes(cmd) || words[0]!.startsWith('./')) {
    const file = scriptFile(words);
    return file ? T.runFile(file) : T.program;
  }
  return T.command;
}

/** A step that only sets up the line (`DB=…`, `cd x`, `echo ---`, `set -e`) and writes no file: it never names the card or counts as a step. */
function setupOnly(s: Segment): boolean {
  if (s.redirects.some((r) => r !== '/dev/null' && !r.startsWith('&'))) return false;
  if (s.words.length === 0) return true;
  if (s.words.every((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))) return true;
  return ['cd', 'echo', 'printf', 'true', ':', 'set', 'export', 'sleep'].includes(base(s.words[0]!));
}

/** Titles known to act only in the folder they run in. Any other may reach a server, another repo or the whole Mac. */
const FOLDER_LOCAL = new Set<string>([
  T.tests, T.lint, T.format, T.types, T.build, T.dev,
  T.read, T.search, T.list, T.write, T.copy, T.move, T.createFolder,
  T.deleteBuild, T.deleteFolders, T.deleteFile, T.deleteFiles,
  T.gitLook, T.gitStage, T.gitCommit, T.gitSwitch, T.gitApply, T.gitClean, T.discard, T.deleteBranch, T.gitRewrite,
]);
/** Words that turn a folder command into a whole-Mac one, or take its targets from somewhere not on the line. */
const BEYOND = new Set(['--global', '--system', 'xargs']);
const MOVES = new Set(['cd', 'pushd', 'ssh']);
/** What stands before and after the file's name in a title that names one. */
const FILE_WORDS = T.runFile('\n').split('\n');
const ELSEWHERE_FLAGS = new Set(['-C', '--dir', '--cwd', '--prefix', '--git-dir', '--work-tree']);

/**
 * ticket 2018: the title with where it runs ("Run tests in harbor-api"). `place` is the chat's project. It is added only when the title and
 * every step of the line are known to stay in the folder, and no step changes folder or names a path outside it: a place is never guessed.
 */
export function titleInPlace(title: string, command: string, place: string | null | undefined, ctx: JudgeContext | null = null): string {
  if (!place) return title;
  const plain = title.replace(/ and \d+ more steps?$/, '');
  // ticket 2023: a title that names two steps ("Run tests and build the project") stays in the folder only when both do.
  const segments = splitCommand(command).segments;
  // ticket 2032: a named script stands in the folder it is started from (`inside` checks its path, its runner and the values set for it): the place says where it runs, not what it reaches.
  const files = new Set(segments.filter((s) => !s.words.some((w) => PACKAGERS.includes(base(w)))).map((s) => segmentTitle(s, ctx)).filter((t) => t.startsWith(FILE_WORDS[0]!) && t.endsWith(FILE_WORDS[1]!) && SCRIPT_FILE.test(t.slice(FILE_WORDS[0]!.length, -FILE_WORDS[1]!.length))));
  const here = (t: string): boolean => FOLDER_LOCAL.has(t) || files.has(t);
  const stays = here(plain) || plain.split(' and ').every((part) => here(part.charAt(0).toUpperCase() + part.slice(1)));
  const local = (s: Segment): boolean => setupOnly(s) || (here(segmentTitle(s, ctx)) && !s.words.some((w) => BEYOND.has(w)));
  if (!stays || !segments.every(local)) return title;
  const inside = (word: string): boolean => {
    // `NODE_OPTIONS="--require /tmp/hook.js"`, `PATH=/tmp/bin:$PATH`: a value may name several places, each one counts.
    const value = /^-{0,2}[A-Za-z_][\w-]*=([\s\S]*)$/.exec(word)?.[1];
    if (value !== undefined && /[\s:,=]/.test(value)) return value.split(/[\s:,=]+/).every(inside);
    const w = word.replace(/^[^=]*=/, '').replace(/^\d*>+/, '');
    if (w === '/dev/null') return true;
    if (/(^|\/)\.\.(\/|$)/.test(w) || w.startsWith('~') || w.startsWith('$')) return false;
    return !w.startsWith('/') || (!!ctx && (w === ctx.cwd || w.startsWith(`${ctx.cwd}/`)));
  };
  const elsewhere = segments.some((s) => MOVES.has(s.words[0] ?? '') || s.words.some((w) => ELSEWHERE_FLAGS.has(w)) || ![...s.words, ...s.redirects].every(inside));
  return elsewhere ? title : T.inPlace(title, place);
}

/**
 * The plain title for a shell command. `ctx` lets it name "the whole project folder"; without it the title never guesses a folder.
 * IDX-1404: a pipeline (`sqlite3 … | awk … | head -8`) is ONE step: the later stages only shape the output. "and N more steps" counts only
 * the other separate steps that do something (not set-up lines like `DB=…` or `echo ---`, and not read-only looks). ticket 2023: with exactly
 * two such steps both are named, in the order they run, when the title stays short. A held or secret step still comes first: it is why the card is here.
 */
export function commandTitle(command: string, ctx: JudgeContext | null = null, held: readonly string[] = []): string {
  const { pipeToShell } = splitCommand(command);
  if (pipeToShell) return T.pipeToShell;
  const judgeCtx = ctx ?? { cwd: '/', home: '/' };
  // Pipelines: a step whose operator is `|` joins the one before it.
  const pipelines: string[][] = [];
  for (const st of splitSteps(command, true)) {
    if (st.op === '|' && pipelines.length > 0) pipelines[pipelines.length - 1]!.push(st.text);
    else pipelines.push([st.text]);
  }
  // A reader at the end of a pipe (`| tail`, `| grep`) only shows the output: it never names the card.
  const READERS = ['tail', 'head', 'grep', 'rg', 'wc', 'sort', 'uniq', 'less', 'jq', 'cat', 'tee', 'cut', 'awk', 'sed', 'column', 'tr', 'xargs'];
  const rate = (s: Segment) => {
    const text = [...s.words].join(' ');
    const r = approvalForCommand(text, judgeCtx);
    const secret = /^(Reads a credential|Touches a credential|Prints a password|Prints your environment)/.test(r.reason);
    return { s, rank: RANK[r.level] + (secret ? 0.5 : 0), secret, print: /^Prints/.test(r.reason) };
  };
  type Rated = ReturnType<typeof rate>;
  // On a tie, a step that says what it is ("Read a database") beats a generic look ("List files").
  const generic = new Set<string>([T.read, T.search, T.list, T.gitLook, T.setup, T.command]);
  const scoreOf = (r: Rated): number => r.rank * 2 + (r.secret || !generic.has(segmentTitle(r.s, ctx)) ? 1 : 0);
  const collect = (keepSetup: boolean): { lead: Rated; texts: string[] }[] => {
  const steps: { lead: Rated; texts: string[] }[] = [];
  // `DB=…/idx.db; sqlite3 "$DB"`: the step is judged with the value the line gave the name, as the Bypass classifier does.
  const vars = new Map<string, string>();
  const subst = (w: string): string => w.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, n: string) => vars.get(n) ?? m);
  for (const p of pipelines) {
    const segs = p.flatMap((t, i) => splitCommand(t).segments.map((s) => ({ s: { words: s.words.map(subst), redirects: s.redirects.map(subst) }, own: s.words.join(' '), stage: i })))
      .filter((x) => x.s.words.length > 0 || x.s.redirects.length > 0);
    for (const x of segs) {
      if (x.s.words.length > 0 && x.s.words.every((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))) {
        for (const w of x.s.words) { const i = w.indexOf('='); vars.set(w.slice(0, i), w.slice(i + 1)); }
      }
    }
    const real = keepSetup ? segs : segs.filter((x) => !setupOnly(x.s));
    if (real.length === 0) continue;
    // `xargs rm` at the end of a pipe deletes: it still leads. Other readers only shape what the first stage printed.
    const doers = real.filter((x) => x.stage === 0 || !READERS.includes(base(x.s.words[0] ?? '')) || base(x.s.words[0] ?? '') === 'xargs' || x.s.redirects.length > 0);
    const rated = (doers.length > 0 ? doers : real).map((x) => rate(x.s));
    // The stage that says the most names the step; on a tie the LATER stage wins (`cat secret | curl -d @- …` sends it).
    const lead = rated.reduce((a, b) => (scoreOf(b) >= scoreOf(a) ? b : a));
    steps.push({ lead, texts: segs.map((x) => x.own) });
  }
  return steps;
  };
  // A line that is only set-up (`echo $GITHUB_TOKEN`) is named by what it does.
  const found = collect(false);
  const steps = found.length > 0 ? found : collect(true);
  if (steps.length === 0) return T.command;
  // A step Bypass held names the card: it is the reason the card is here.
  const heldSteps = held.length > 0 ? steps.filter((st) => st.texts.some((t) => held.some((h) => h.trim() === t.trim() || h.includes(t)))) : [];
  const score = (st: { lead: Rated }): number => scoreOf(st.lead);
  const best = (list: { lead: Rated; texts: string[] }[]) => list.reduce((a, b) => (score(b) > score(a) ? b : a));
  const heldStep = heldSteps.length > 0 ? best(heldSteps) : undefined;
  // Secrets first: a step that reads or prints a secret names the card, whatever else the line does.
  const top = heldStep ?? best(steps);
  const title = top.lead.secret ? (top.lead.print ? T.printSecret : T.readSecret) : segmentTitle(top.lead.s, ctx);
  // Other steps that only read (list, search, look at git) feed or check the main one; only steps that do something count as "more".
  const quiet = new Set<string>([T.read, T.search, T.list, T.gitLook, T.setup, T.readDatabase]);
  const isQuiet = (t: string): boolean => quiet.has(t) || t.startsWith(T.cloudRead(''));
  const others = steps.filter((x) => x !== top && !isQuiet(segmentTitle(x.lead.s, ctx)));
  if (others.length === 1) {
    const other = others[0]!;
    const named = other.lead.secret ? (other.lead.print ? T.printSecret : T.readSecret) : segmentTitle(other.lead.s, ctx);
    const leads = heldStep !== undefined || top.lead.secret;
    const [first, second] = !leads && steps.indexOf(other) < steps.indexOf(top) ? [named, title] : [title, named];
    const both = T.pair(first, second);
    if (first !== second && named !== T.command && title !== T.command && both.length <= APPROVAL_CARD.titleMaxChars) return both;
  }
  return others.length > 0 ? T.andMore(title, others.length) : title;
}
