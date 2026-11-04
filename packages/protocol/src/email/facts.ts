/**
 * IDX-933: facts an email states about one command, read from the command itself (pure, browser-safe): what it touched, what it could
 * cost, and how to undo it. Each is honest about its limits: a target IDX cannot read is left out, an amount IDX cannot see is said to be
 * unknown, and an undo IDX cannot give is "cannot be undone" or "no undo known", never a made-up command.
 */
import { PRODUCT_NAME } from '../config.js';
import { BYPASS_HELD, type HeldCategory } from '../config-bypass.js';
import type { UndoVerdict } from '../config-email.js';
import { EMAIL } from '../config-email.js';
import { cloudAction, splitSteps, wordsOf } from '../command-steps.js';

export interface Fact { label: string; value: string }
/** `commands` undo it (run on the Mac); `inspect` only looks (never shown as an undo). */
export interface UndoPlan { verdict: UndoVerdict; text: string; commands: string[]; inspect: string[] }
export interface CostLine { provider: string; text: string }

const isFlag = (w: string): boolean => w.startsWith('-');
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'nohup', 'time', 'xargs']);
const sq = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The simple commands of a shell line, each as its words (env assignments and wrappers like sudo dropped). */
export function commandsOf(command: string): string[][] {
  const out: string[][] = [];
  for (const step of splitSteps(command, true)) {
    let { words } = wordsOf(step.text);
    for (;;) {
      while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words = words.slice(1);
      if (words.length > 0 && WRAPPERS.has(words[0]!)) { words = words.slice(1); while (words.length > 0 && isFlag(words[0]!)) words = words.slice(1); continue; }
      break;
    }
    if (words.length > 0) out.push(words.map((w, i) => (i === 0 ? w.split('/').pop()! : w)));
  }
  return out;
}

/** `git push [flags] <remote> <refspec…>`: the remote, the branches it writes and whether it forces. */
export function gitPush(words: readonly string[]): { remote: string; branches: string[]; force: boolean; del: boolean } | null {
  if (words[0] !== 'git') return null;
  let i = 1;
  while (i < words.length && isFlag(words[i]!)) { if (/^-(C|c)$/.test(words[i]!)) i++; i++; }
  if (words[i] !== 'push') return null;
  const rest = words.slice(i + 1);
  const flags = rest.filter(isFlag);
  const pos = rest.filter((w) => !isFlag(w));
  const force = flags.some((f) => /^(--force(-with-lease(=.*)?)?|--force-if-includes|-[a-zA-Z]*f[a-zA-Z]*)$/.test(f)) || pos.slice(1).some((r) => r.startsWith('+'));
  const del = flags.includes('--delete') || flags.includes('-d') || pos.slice(1).some((r) => r.startsWith(':'));
  const branches = pos.slice(1).map((r) => r.replace(/^\+/, '')).map((r) => (r.includes(':') ? r.split(':').pop()! : r)).map((r) => r.replace(/^refs\/heads\//, '')).filter((b) => b !== '');
  return { remote: pos[0] ?? '', branches, force, del };
}

const PATHY = /^(\/|~|\.\.?\/|\$HOME\/|\$\{?\w+\}?\/)/;
const hostOf = (w: string): string | null => {
  const url = /^[a-z][a-z0-9+.-]*:\/\/([^/\s:?#@]+@)?([^/\s:?#]+)/i.exec(w);
  if (url) return url[2]!.toLowerCase();
  if (/\s/.test(w)) return null;
  const scp = /^(?:[\w.-]+@)?([a-z0-9][\w-]*(?:\.[\w-]+)*\.[a-z]{2,}):(?!\/\/)/i.exec(w);
  return scp ? scp[1]!.toLowerCase() : null;
};

/** What the command touched, as far as its own words say (paths, hosts, branches, packages, cloud actions, settings). */
export function touchedBy(command: string, kinds: readonly HeldCategory[]): Fact[] {
  const facts: Fact[] = [];
  const add = (label: string, value: string): void => { if (value !== '' && !facts.some((f) => f.label === label && f.value === value)) facts.push({ label, value }); };
  for (const words of commandsOf(command)) {
    const cmd = words[0]!;
    const args = words.slice(1);
    const push = gitPush(words);
    if (push) {
      if (push.remote) add('Remote', push.remote);
      for (const b of push.branches) add(push.del ? 'Deleted branch' : 'Branch', b);
      if (push.force) add('Mode', 'Force: rewrites the branch history on the remote');
      continue;
    }
    if (cmd === 'git' && args[0] === 'config') {
      const key = args.slice(1).find((w) => !isFlag(w));
      if (key) add(args.includes('--global') || args.includes('--system') ? 'Git setting (all repos)' : 'Git setting', key);
      continue;
    }
    if (cmd === 'defaults' && (args[0] === 'write' || args[0] === 'delete')) { add('System setting', args.slice(1, 3).filter((w) => !isFlag(w)).join(' ')); continue; }
    if (cmd === 'launchctl') { add('Background service', args.filter((w) => !isFlag(w)).slice(1).join(' ')); continue; }
    if (['npm', 'pnpm', 'yarn', 'bun', 'cargo'].includes(cmd) && args.includes('publish')) { add('Published to', cmd === 'cargo' ? 'crates.io' : 'npm registry'); continue; }
    if (cmd === 'docker' && args[0] === 'push') { add('Image', args.find((w, i) => i > 0 && !isFlag(w)) ?? ''); continue; }
    if (cmd === 'gh' && args[0] === 'release') { add('Release', args.slice(2).find((w) => !isFlag(w)) ?? args[1] ?? ''); continue; }
    if (['vercel', 'netlify', 'wrangler', 'firebase', 'fly', 'flyctl'].includes(cmd) && args.some((w) => /^(deploy|--prod)$/.test(w))) { add('Deployed with', cmd); }
    const cloud = cloudAction(words);
    if (cloud && cloud.verb !== 'read') add(cloud.provider, cloud.action || cloud.cli);
    for (const a of args) {
      const at = /^(?:[\w-]+=)?@(.+)$/.exec(a);
      if (at && PATHY.test(at[1]!)) { add('Sent file', at[1]!); continue; }
      const host = hostOf(a);
      if (host) { add('Host', host); continue; }
      if (!isFlag(a) && PATHY.test(a)) add(kinds.includes('delete-outside') && /^(rm|rmdir|unlink|shred|trash)$/.test(cmd) ? 'Deleted' : 'Path', a);
    }
  }
  return facts.slice(0, EMAIL.maxTargets);
}

/** For a "Spend money" command: where the money goes and that IDX cannot see the amount. Null for any other command. */
export function costOf(command: string, kinds: readonly HeldCategory[]): CostLine | null {
  if (!kinds.includes('spend')) return null;
  let provider = '';
  for (const words of commandsOf(command)) {
    const cloud = cloudAction(words);
    if (cloud) { provider = cloud.provider; break; }
    const host = words.map(hostOf).find((h) => h !== null);
    if (host) { provider = host; break; }
  }
  const at = provider === '' ? 'the provider' : provider;
  return { provider, text: `Can cost money at ${at}. ${PRODUCT_NAME} cannot see the amount; the budget limit at ${at} is the real cap.` };
}

const RANK: Record<UndoVerdict, number> = { yes: 3, partly: 2, unknown: 1, no: 0 };

/** How to undo a command that ran, from its kinds and its own words. Several kinds: the weakest verdict, every step. */
export function undoPlan(command: string, kinds: readonly HeldCategory[]): UndoPlan {
  const plans = [...new Set(kinds)].map((k) => ({ inspect: [] as string[], ...undoOne(command, k) })).filter((p) => p.text !== '' || p.commands.length > 0 || p.inspect.length > 0);
  if (plans.length === 0) return { verdict: 'unknown', text: '', commands: [], inspect: [] };
  const verdict = plans.reduce<UndoVerdict>((v, p) => (RANK[p.verdict] < RANK[v] ? p.verdict : v), 'yes');
  return { verdict, text: [...new Set(plans.map((p) => p.text).filter(Boolean))].join(' '), commands: [...new Set(plans.flatMap((p) => p.commands))], inspect: [...new Set(plans.flatMap((p) => p.inspect))] };
}

function undoOne(command: string, kind: HeldCategory): Omit<UndoPlan, 'inspect'> & { inspect?: string[] } {
  const all = commandsOf(command);
  const has = (re: RegExp): string[] | undefined => all.find((w) => re.test(w.join(' ')));
  switch (kind) {
    case 'force-push': {
      const p = all.map(gitPush).find((x) => x && x.force && x.remote !== '' && x.branches.length === 1);
      if (!p) return { verdict: 'partly', text: 'The old commits are still on the Mac that pushed: find them with git reflog and push them back.', commands: ['git reflog -n 20'] };
      const prev = `${p.remote}/${p.branches[0]}@{1}`;
      return {
        verdict: 'yes',
        text: `The old ${p.branches[0]} is still on this Mac: it is where ${p.remote}/${p.branches[0]} pointed before the push. Check it, then push it back.`,
        commands: [`git log --oneline -5 ${sq(prev)}`, `git push --force-with-lease ${p.remote} ${sq(`${prev}:${p.branches[0]}`)}`],
      };
    }
    case 'secret':
      return { verdict: 'no', text: 'A secret that left the Mac cannot be taken back. Rotate it at its provider now, then update the places that use it.', commands: [] };
    case 'spend':
      return { verdict: 'partly', text: 'Stop or delete what it started at the provider. Money already spent is not refunded.', commands: [] };
    case 'delete-outside': {
      if (has(/^trash\b/)) return { verdict: 'yes', text: 'They went to the Trash: open it and choose Put Back.', commands: [] };
      return { verdict: 'no', text: `rm skips the Trash, and ${PRODUCT_NAME} keeps no copy of files outside the project. Only a backup (such as Time Machine) can bring them back.`, commands: [] };
    }
    case 'remote-delete':
      return { verdict: 'partly', text: BYPASS_HELD.undo['remote-delete'], commands: [] };
    case 'publish': {
      const rel = all.find((w) => w[0] === 'gh' && w[1] === 'release' && w[2] === 'create');
      const tag = rel?.slice(3).find((w) => !isFlag(w));
      if (tag) return { verdict: 'partly', text: 'Delete the release and its tag. Anyone who already downloaded it keeps their copy.', commands: [`gh release delete ${sq(tag)} --cleanup-tag --yes`] };
      if (has(/^vercel\b/)) return { verdict: 'partly', text: 'Put the previous deployment back.', commands: ['vercel rollback'] };
      if (has(/^wrangler\b.*\bdeploy\b/)) return { verdict: 'partly', text: 'Put the previous version back.', commands: ['wrangler rollback'] };
      if (has(/^(npm|pnpm|yarn|bun)\b.*\bpublish\b/)) return { verdict: 'partly', text: 'npm allows unpublishing for 72 hours when nothing depends on the version (npm unpublish <name>@<version>); after that, deprecate it (npm deprecate).', commands: [] };
      return { verdict: 'partly', text: BYPASS_HELD.undo.publish, commands: [] };
    }
    case 'system': {
      const def = all.find((w) => w[0] === 'defaults' && w[1] === 'write');
      if (def && def[2] && def[3]) return { verdict: 'partly', text: 'Remove the setting it wrote (if it had a value before, write that back instead).', commands: [`defaults delete ${sq(def[2])} ${sq(def[3])}`] };
      const lc = all.find((w) => w[0] === 'launchctl' && (w[1] === 'load' || w[1] === 'bootstrap'));
      if (lc) {
        const args = lc.slice(2).filter((w) => !isFlag(w)).map(sq).join(' ');
        return { verdict: 'yes', text: 'Unload the background service it loaded.', commands: [`launchctl ${lc[1] === 'load' ? 'unload' : 'bootout'} ${args}`.trim()] };
      }
      if (all.some((w) => w[0] === 'pkill' || w[0] === 'killall')) return { verdict: 'partly', text: 'The apps it stopped can be opened again; unsaved work in them is lost.', commands: [] };
      return { verdict: 'unknown', text: `${PRODUCT_NAME} cannot see what admin rights changed. The chat shows the command’s output.`, commands: [] };
    }
    case 'guardrail': {
      const gc = all.find((w) => w[0] === 'git' && w[1] === 'config' && w.includes('--global'));
      const key = gc?.slice(2).find((w) => !isFlag(w));
      if (key && !gc!.includes('--unset')) return { verdict: 'partly', text: 'Remove the setting (if it had a value before, set that back instead).', commands: [`git config --global --unset ${sq(key)}`] };
      return { verdict: 'partly', text: BYPASS_HELD.undo.guardrail, commands: [] };
    }
    case 'write-outside':
      return { verdict: 'partly', text: `${PRODUCT_NAME} keeps no copy of files outside the project. Check the paths above.`, commands: [] };
    case 'pipe-to-shell': {
      const url = all.flatMap((w) => w).find((w) => /^https?:\/\//.test(w));
      return { verdict: 'unknown', text: `${PRODUCT_NAME} cannot see what the script changed; read it to find out.`, commands: [], inspect: url ? [`curl -fsSL ${sq(url)} | less`] : [] };
    }
    default:
      return { verdict: 'unknown', text: '', commands: [] };
  }
}
