import { approvalForCommand, splitCommand, zoneOf, type JudgeContext, type Segment } from './approvals.js';
import { APPROVALS } from './config.js';
import { APPROVAL_CARD } from './config-approval-card.js';
import { cloudAction } from './command-steps.js';

/**
 * ticket 1259: the approval card's title, one plain line that says the thing ("Run tests", "Delete build folders"). Shared by the desktop
 * card, the phone web card and the iPhone card, so the three say the same words. A chained command is named by its riskiest step,
 * with "and N more steps". Unknown commands fall back to "Run a command". Never the agent's name: that is the small line above.
 */
const T = APPROVAL_CARD.copy.titles;
const RANK = { safe: 0, caution: 1, serious: 2 } as const;
const PACKAGERS = ['npm', 'pnpm', 'yarn', 'bun'];
const TEST_WORDS = /^(test|tests|e2e|spec|vitest|jest|pytest|mocha|ava|playwright|cypress)(:|$)/;
const LINT_WORDS = /^(lint|eslint|biome|oxlint|ruff|clippy|prettier|format|fmt|stylelint|flake8|pylint|black|isort|rustfmt)(:|$)/;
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

/** What a tool or script name is for, or null. */
function purposeOf(name: string): string | null {
  const n = base(name).toLowerCase();
  if (TEST_WORDS.test(n)) return T.tests;
  if (LINT_WORDS.test(n)) return T.lint;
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
    if (SHIP_WORDS.test(script)) return /deploy/i.test(script) ? T.deploy : /publish/i.test(script) ? T.publish : T.release;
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
  if (direct) return direct;
  if (cmd === 'git') {
    const g = positional(words, 1, APPROVALS.gitValueFlags);
    const gs = g[0] ?? '';
    if (gs === 'push') return words.some((w) => w === '-f' || w.startsWith('--force') || w === '--mirror' || w.startsWith('+')) ? T.forcePush : T.gitPush;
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
  if (cmd === 'vercel' || cmd === 'netlify' || cmd === 'fly' || cmd === 'flyctl' || cmd === 'wrangler') return T.deploy;
  if (cmd === 'gh' && sub === 'release') return T.publish;
  if (cmd === 'mkdir') return T.createFolder;
  if (cmd === 'cp' || cmd === 'ditto') return T.copy;
  if (cmd === 'mv') return T.move;
  if (['touch', 'tee', 'truncate', 'chmod', 'chown', 'ln', 'install'].includes(cmd) || (cmd === 'sed' && words.includes('-i'))) return T.write;
  if (['grep', 'rg', 'ag', 'egrep', 'fgrep', 'fd', 'find', 'ack'].includes(cmd)) return T.search;
  if (['ls', 'tree', 'exa', 'eza', 'du', 'pwd'].includes(cmd)) return T.list;
  if ((APPROVALS.readCommands as readonly string[]).includes(cmd) || ['sed', 'awk', 'cut'].includes(cmd)) return T.read;
  if (['node', 'python', 'python3', 'ruby', 'deno', 'bash', 'sh', 'zsh', 'perl', 'php', 'tsx'].includes(cmd) || words[0]!.startsWith('./')) return T.program;
  return T.command;
}

/** The plain title for a shell command. `ctx` lets it name "the whole project folder"; without it the title never guesses a folder. */
export function commandTitle(command: string, ctx: JudgeContext | null = null, held: readonly string[] = []): string {
  const { segments, pipeToShell } = splitCommand(command);
  if (pipeToShell) return T.pipeToShell;
  const judgeCtx = ctx ?? { cwd: '/', home: '/' };
  const real = segments.filter((s) => s.words.length > 0 && !['cd', 'echo', 'true', ':', 'set', 'export'].includes(base(s.words[0]!)) || s.redirects.some((r) => r !== '/dev/null' && !r.startsWith('&')));
  const steps = real.length > 0 ? real : segments;
  if (steps.length === 0) return T.command;
  // Secrets first: a step that reads or prints a secret names the card, whatever else the line does.
  const rated = steps.map((s) => {
    const text = [...s.words].join(' ');
    const r = approvalForCommand(text, judgeCtx);
    const secret = /^(Reads a credential|Touches a credential|Prints a password|Prints your environment)/.test(r.reason);
    return { s, rank: RANK[r.level] + (secret ? 0.5 : 0), secret, print: /^Prints/.test(r.reason) };
  });
  // A reader at the end of a pipe (`| tail`, `| grep`) only shows the output: it never names the card.
  const READERS = ['tail', 'head', 'grep', 'rg', 'wc', 'sort', 'uniq', 'less', 'jq', 'cat', 'tee', 'cut', 'awk', 'sed', 'column'];
  const main = rated.filter((r) => !READERS.includes(base(r.s.words[0] ?? '')));
  const pool = main.length > 0 ? main : rated;
  // A step Bypass held names the card: it is the reason the card is here.
  const heldStep = held.length > 0 ? pool.find((r) => held.some((h) => h.trim() === r.s.words.join(' ').trim() || h.includes(r.s.words.join(' ')))) : undefined;
  const top = heldStep ?? pool.reduce((a, b) => (b.rank > a.rank ? b : a));
  const title = top.secret ? (top.print ? T.printSecret : T.readSecret) : segmentTitle(top.s, ctx);
  // Other steps that only read (list, search, look at git) feed or check the main one; only steps that do something count as "more".
  const quiet = new Set<string>([T.read, T.search, T.list, T.gitLook, T.setup]);
  const isQuiet = (t: string): boolean => quiet.has(t) || t.startsWith(T.cloudRead(''));
  const others = pool.filter((x) => x !== top && !isQuiet(segmentTitle(x.s, ctx))).length;
  return others > 0 ? T.andMore(title, others) : title;
}
