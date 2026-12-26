import { combineApproval, DELETE_LIST_CAP, judgeBash, judgeContextFromWire, positionals, splitCommand, stripPrefixes, type JudgeContext } from './approvals.js';
import { APPROVALS, type ApprovalLevel } from './config.js';
import { describeCommand, splitSteps } from './command-steps.js';
import { APPROVAL_CARD, APPROVAL_FLOW, DANGER_RULES } from './config-approval-card.js';

/**
 * One risk rating for every surface that shows a request: the desktop card, the Inbox row, the phone web card and the iPhone card.
 * The host's level is a floor. A reading of the command may raise it (a delete, a deploy, an unknown command) and may supply the
 * sentence; it never lowers what the host decided. A held request, a serious verdict, and a delete or spend with no verdict are High.
 * A request with no verdict is Medium: a confirm, never claimed to be Low.
 */
export type RequestTier = 'low' | 'medium' | 'high';

export interface JudgedRequest {
  tool: string;
  input?: unknown;
  risk?: { level: ApprovalLevel; reason?: string | undefined; ruleId?: string | undefined } | null | undefined;
  held?: unknown;
  judgeCwd?: string | undefined;
  judgeHome?: string | undefined;
}

/** The shell command of a Bash request, or null. */
export function shellCommandOf(p: Pick<JudgedRequest, 'tool' | 'input'>): string | null {
  const command = (p.input as { command?: unknown } | null | undefined)?.command;
  return p.tool === 'Bash' && typeof command === 'string' ? command : null;
}

/** The folder and home the host judged against. Never a stand-in path. */
export function judgeContextOf(p: Pick<JudgedRequest, 'judgeCwd' | 'judgeHome'>, overlay?: JudgeContext | null): JudgeContext | null {
  if (overlay?.cwd && overlay.home) return overlay;
  if (p.judgeCwd && p.judgeHome) return judgeContextFromWire(p.judgeCwd, p.judgeHome);
  return null;
}

/** Red is only for a request that deletes or can spend money (by its steps, or the judge's rule for other tools). */
export function requestDanger(p: Pick<JudgedRequest, 'tool' | 'input' | 'risk'>): boolean {
  const command = shellCommandOf(p);
  if (command) return describeCommand(command).danger;
  const rule = p.risk?.ruleId;
  if (!rule) return false;
  if (DANGER_RULES.ids.includes(rule)) return true;
  return rule === 'mcp.serious' && DANGER_RULES.mcpName.test(p.tool);
}

const tierOf = (level: ApprovalLevel): RequestTier => (level === 'safe' ? 'low' : level === 'serious' ? 'high' : 'medium');

/**
 * The tier of one request. `irreversible` lets a surface that reads the command more closely (a hard reset, a force push) raise it
 * to High as well; it can only raise.
 */
export function requestTier(p: JudgedRequest, ctx?: JudgeContext | null, irreversible = false): RequestTier {
  if (p.held || irreversible || p.risk?.level === 'serious' || (!p.risk && requestDanger(p))) return 'high';
  const shown = combineApproval(shellCommandOf(p), p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, judgeContextOf(p, ctx));
  return tierOf(shown.level);
}

const L = APPROVAL_CARD.copy.loses;
/** What a command throws away or deletes, as far as its own words say it. */
interface Loss { changes: boolean; commits: boolean; paths: string[]; folders: boolean; branch: boolean; stash: boolean; untracked: 'new' | 'all' | null }
/** Read from the words only, never guessed: null = nothing here that this app can name. */
function lossOf(command: string): Loss | null {
  const out: Loss = { changes: false, commits: false, paths: [], folders: true, branch: false, stash: false, untracked: null };
  let any = false;
  for (const s of splitCommand(command).segments) {
    const words = stripPrefixes(s.words);
    const cmd = (words[0] ?? '').split('/').pop() ?? '';
    const has = (...flags: string[]): boolean => words.some((w) => flags.includes(w));
    if (cmd === 'git') {
      const [sub, ...rest] = positionals(words, APPROVALS.gitValueFlags);
      if (sub === 'reset' && has('--hard')) {
        out.changes = any = true;
        // Anything but the commit it stands on moves the branch there: what was only on it is gone.
        if (rest[0] !== undefined && rest[0] !== 'HEAD' && rest[0] !== '@') out.commits = true;
      } else if ((sub === 'checkout' && (has('--', '-f', '--force') || rest.includes('.'))) || (sub === 'restore' && !(has('--staged') && !has('--worktree'))) || (sub === 'switch' && has('--discard-changes', '-f', '--force'))) out.changes = any = true;
      else if (sub === 'clean' && !words.some((w) => w === '--dry-run' || /^-[a-zA-Z]*n/.test(w))) { out.untracked = words.some((w) => /^-[a-zA-Z]*[xX]/.test(w)) ? 'all' : out.untracked ?? 'new'; any = true; }
      else if (sub === 'stash' && (rest[0] === 'drop' || rest[0] === 'clear')) out.stash = any = true;
      else if (sub === 'branch' && words.some((w) => w === '-D' || w === '-fd' || w === '-df' || ((w === '--delete' || w === '-d') && has('-f', '--force')))) out.branch = any = true;
    } else if (['rm', 'rmdir', 'unlink', 'trash'].includes(cmd)) {
      const names = words.slice(1).filter((w) => !w.startsWith('-')).map((w) => w.replace(/^(\.\/)+(?=.)/, '').replace(/(.)\/+$/, '$1'));
      if (names.length === 0) continue;
      out.paths.push(...names);
      // Called folders only where the name is one: a build folder, deleted with everything in it.
      if (!words.some((w) => w === '--recursive' || /^-[a-zA-Z]*[rR]/.test(w)) || !names.every((n) => (APPROVALS.disposableDirs as readonly string[]).includes(n.split('/').pop()!))) out.folders = false;
      any = true;
    }
  }
  return any ? out : null;
}
const kindsOf = (x: Loss): number => [x.changes, x.paths.length > 0, x.branch, x.stash, x.untracked !== null].filter(Boolean).length;
const sentences = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.map((x) => x.replace(/\.$/, '')).join('. ')}.` : parts[0] ?? '');
function lossSentence(x: Loss): string {
  const names = [...new Set(x.paths)];
  const shown = names.length > DELETE_LIST_CAP ? [...names.slice(0, DELETE_LIST_CAP), L.morePaths(names.length - DELETE_LIST_CAP)] : names;
  const gone = [...shown, ...(x.branch ? [L.branch] : []), ...(x.stash ? [L.stash] : []), ...(x.untracked ? [x.untracked === 'new' ? L.newFiles : L.untracked] : [])];
  return sentences([...(x.commits ? [L.commits] : x.changes ? [L.changes] : []), ...(gone.length > 0 ? [L.deletes(gone)] : [])]);
}

/**
 * Ticket 2039: the reason in two parts: `loses`, everything this app can name that the command throws away or deletes, and `other`, the judge's
 * sentence when it is about something else (a force push, a delete outside the project): that one is never replaced, only added to.
 */
export function reasonParts(p: JudgedRequest, ctx?: JudgeContext | null): { other: string | null; loses: string | null } {
  if (p.held) return { other: null, loses: null };
  const command = shellCommandOf(p);
  const place = judgeContextOf(p, ctx);
  const read = combineApproval(command, p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, place).reason;
  // ticket 2018: a sentence that is only the command's own first words ("npm run") repeats the line under it.
  const reason = read && command && `${command.trim()} `.startsWith(`${read.trim()} `) ? null : read;
  if (!command || !reason) return { other: reason, loses: null };
  const derived = (text: string): string | null => combineApproval(text, null, false, place).reason;
  // The steps that lose something and that the judge has nothing worse to say about.
  const steps = splitSteps(command, true).map((s) => s.text).filter((t) => { const j = judgeBash(t, place ?? { cwd: '/', home: '/' }); return j.level !== 'serious' && lossOf(t) !== null; });
  if (steps.length === 0) return { other: reason, loses: null };
  const all = steps.join(' && ');
  const loss = lossOf(all)!;
  if (reason === lossSentence(loss) || derived(all) === reason || steps.some((t) => derived(t) === reason)) return { other: null, loses: loss.commits || kindsOf(loss) > 1 ? lossSentence(loss) : reason };
  return { other: reason, loses: derived(command) === reason ? lossSentence(loss) : null };
}

/** The sentence under the risk words: the host's, with everything the command loses. The host's stays when the command did not raise the level. */
export function requestReason(p: JudgedRequest, ctx?: JudgeContext | null): string | null {
  const { other, loses } = reasonParts(p, ctx);
  return other || loses ? sentences([other, loses].filter((x) => x !== null)) : null;
}

const plainWords = (s: string): string[] => (s.toLowerCase().match(/[\w./~@:-]*\w/g) ?? []).filter((w) => w !== 'a' && w !== 'the').map((w) => w.replace(/^deletes$/, 'delete'));
/**
 * Ticket 2047: a sentence under the title that only says the title again ("Delete AWS resources" over "aws s3 rm: deletes AWS resources") is left
 * out. Only the fixed sentences that name nothing of their own can go; one that names a path, a branch or a place always stays, also when its name
 * is a word of the title ("Deletes build" under "Delete build folders in harbor-api").
 */
const NAMES_NOTHING: ReadonlySet<string> = new Set([L.changes, L.commits, ...[L.branch, L.stash, L.newFiles, L.untracked].map((x) => L.deletes([x]))]);
const CLOUD_DELETE = /^[\w./ -]{1,40}: (?=deletes [\w ]+ resources$)/i;
export function reasonBeyondTitle(reason: string | null, title: string): string | null {
  if (!reason) return null;
  const said = new Set(plainWords(title));
  const plain = reason.replace(/\.$/, '');
  if (!NAMES_NOTHING.has(plain) && !CLOUD_DELETE.test(plain)) return reason;
  return plainWords(plain.replace(CLOUD_DELETE, '')).every((w) => said.has(w)) ? null : reason;
}

/** What one step of a command loses, as Review says it: "Deletes the build and dist folders". Null = its own reason says it, or a worse thing about it. */
export function stepLoses(p: JudgedRequest): string | null {
  const command = shellCommandOf(p);
  const x = command ? lossOf(command) : null;
  if (!x || kindsOf(x) !== 1 || !reasonParts(p).loses || reasonParts(p).other) return null;
  if (x.paths.length > 0) return x.folders && new Set(x.paths).size <= DELETE_LIST_CAP ? L.folders([...new Set(x.paths)]) : null;
  return x.untracked ? L.deletes([L.untracked]) : null;
}

/** "Low risk" / "Medium risk" / "High risk". */
export const tierWord = (tier: RequestTier): string => APPROVAL_FLOW.copy.risk[tier];
