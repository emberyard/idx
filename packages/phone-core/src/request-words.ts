import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { judgeContextOf, reasonParts, requestReason, shellCommandOf, stepLoses } from '@idx/protocol/approval-tier';
import { alwaysLabel, splitSteps, type AlwaysScope } from '@idx/protocol/command-steps';
import { WORDS } from '@idx/protocol/config';
import type { Permission } from '@idx/protocol/schemas';
import { commandTitle } from '@idx/protocol/command-title';
import type { JudgeContext } from '@idx/protocol/approvals';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

/**
 * ticket 2024: what a request will do, in plain words, for the phone's request title and its Allow button. Built on the same title the Mac
 * makes (`commandTitle`); it only ever says more, and only what every step is known to do.
 */
const T = APPROVAL_CARD.copy.titles;
/** Steps that only look: they are not an outcome. */
const QUIET = new Set<string>([T.read, T.search, T.list, T.gitLook, T.setup, T.readDatabase]);
/** The most outcomes one title names; past that it keeps the Mac's "and N more steps". */
const MOST = 3;

/** Titles that begin with "Delete": after one of them "delete untracked files" is only "untracked files". */
const DELETES = new Set<string>([T.deleteFile, T.deleteFiles, T.deleteBuild, T.deleteFolders, T.deleteBranch, T.deleteProject]);
const lower = (w: string): string => w.charAt(0).toLowerCase() + w.slice(1);

/**
 * The request's title. "Throw away changes and 2 more steps" becomes "Throw away changes, delete build folders and untracked files". On the phone the
 * project is never in it: the chat's header, or the line under the title, always names it.
 */
export function outcomeTitle(command: string, ctx: JudgeContext | null, held: readonly string[] = []): string {
  const title = commandTitle(command, ctx, held);
  const two = [...DELETES].find((d) => title === T.pair(d, T.gitClean));
  if (two) return T.pair(two, T.gitCleanToo);
  const more = / and (\d+) more steps?$/.exec(title);
  if (!more || Number(more[1]) + 1 > MOST) return title;
  // Each pipeline is one step, named on its own.
  const pipes: string[] = [];
  for (const step of splitSteps(command, true)) {
    if (step.op === '|' && pipes.length > 0) pipes[pipes.length - 1] += ` | ${step.text}`;
    else pipes.push(step.text);
  }
  const lead = title.slice(0, more.index);
  const rest = pipes.filter((p) => !/^(cd|echo|printf|true|set|export|sleep)\b|^[A-Za-z_]\w*=\S*$/.test(p))
    .map((p) => commandTitle(p, ctx)).filter((t) => !QUIET.has(t) && !t.startsWith(T.cloudRead('')));
  const at = rest.indexOf(lead);
  // Every counted step must be named, and none of them by a guess: else the Mac's words stand.
  if (at < 0 || rest.length !== Number(more[1]) + 1 || rest.includes(T.command)) return title;
  const words = [...new Set([lead, ...rest.filter((_, i) => i !== at)])].map((w, i, list) => (i === 0 ? w : w === T.gitClean && DELETES.has(list[i - 1]!) ? T.gitCleanToo : lower(w)));
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The word on Allow: what it lets happen, only for a request that does one known thing (`title` as `outcomeTitle` gave it). */
export function allowWordFor(title: string): string {
  // ticket 2032: a title that names the branch is still a force push.
  const known = title.startsWith(T.forcePushTo('')) && !title.includes(' and ') ? T.forcePush : title;
  return PHONE_WORK.copy.allowWords[known] ?? PHONE_WORDS.buttons.allow;
}

/** The one rule Always allow would save, when it is a command and everything after it; else null. */
function ruleAndAfter(scope: AlwaysScope): string | null {
  if (scope.kind === 'patterns') return scope.patterns.length === 1 ? scope.patterns[0]! : null;
  return scope.kind === 'rules' && scope.patterns.length === 1 && scope.patterns[0]!.endsWith(' *') ? scope.patterns[0]!.slice(0, -2) : null;
}

/**
 * Ticket 2039: what Always allow covers and for how long, said before it can be granted (the Mac's own step, `AlwaysStep`). `list` is every
 * rule, mode and folder it would save, never cut; empty = the request itself.
 */
export function alwaysWords(scope: AlwaysScope, agent: string): { covers: string | null; list: readonly string[]; lasts: string } {
  const A = WORDS.always;
  const C = APPROVAL_CARD.copy;
  const rule = ruleAndAfter(scope);
  return {
    covers: rule ? A.covers.startsWith(agent) : scope.kind === 'exact' ? (scope.command ? A.covers.exact(agent) : `${alwaysLabel(scope)}.`) : scope.kind === 'tool' ? A.covers.tool(agent, scope.tool) : null,
    list: rule ? [rule] : 'patterns' in scope ? scope.patterns : [],
    lasts: scope.hint === C.alwaysHintChat ? A.lasts.chat : scope.hint === C.alwaysHintProject ? A.lasts.project(agent) : scope.hint === C.alwaysHintUser ? A.lasts.user(agent) : `${scope.hint}.`,
  };
}

/**
 * Ticket 2039: a chain of commands as Review reads it: every step with what it does or loses, in the same sentences the risk line uses. Empty
 * for one step: the request's own title and reason say it.
 */
export function stepWords(p: Permission): Array<{ text: string; does: string }> {
  const command = shellCommandOf(p);
  const steps = command ? splitSteps(command) : [];
  if (steps.length < 2) return [];
  return steps.map(({ text: raw }) => {
    // A line carried over with a backslash is the same step: with the backslash in front the step would read as an unknown command.
    const text = raw.replace(/^(?:\\\r?\n\s*)+/, '');
    const one = { tool: 'Bash', input: { command: text }, judgeCwd: p.judgeCwd, judgeHome: p.judgeHome };
    return { text, does: stepLoses(one) ?? requestReason(one) ?? commandTitle(text, judgeContextOf(p)) };
  });
}

/**
 * Ticket 2051: the lines Review shows over the whole command, in the order the steps run. Neighbours that do the same are one line that says how many
 * they are, so a line never stands for more steps than it says.
 */
export function stepLines(steps: ReturnType<typeof stepWords>): string[] {
  const runs: Array<{ does: string; n: number }> = [];
  for (const { does } of steps) {
    const last = runs.at(-1);
    if (last?.does === does) last.n += 1; else runs.push({ does, n: 1 });
  }
  return runs.map((x) => (x.n === 1 ? x.does : PHONE_WORK.copy.answer.steps(x.n, x.does)));
}

/** The one line about what a request loses: the Mac's own sentence for a held one, else the shared reading. A low risk loses nothing worth a line. */
export const losesLine = (p: Permission, tier: 'low' | 'medium' | 'high'): string | null => (p.held ? p.held.reason : tier === 'low' ? null : requestReason(p));

/**
 * Ticket 2051: the title of a card that has the losing line under it (`outcomeTitle` gave `title`). Where every step of a chain loses something and the
 * line names all of it, the title is the Mac's short one ("Throw away changes and 2 more steps"): nothing is said twice. Else the title names every step.
 */
export function titleOverLoss(p: Permission, title: string): string {
  const command = shellCommandOf(p);
  const said = command && !p.held ? reasonParts(p) : null;
  if (!command || !said?.loses || said.other) return title;
  const loses = (text: string): boolean => reasonParts({ tool: 'Bash', input: { command: text }, judgeCwd: p.judgeCwd, judgeHome: p.judgeHome }).loses !== null;
  return splitSteps(command).every((x) => loses(x.text)) ? commandTitle(command, judgeContextOf(p)) : title;
}

/** What stands over the steps in Review: only what no step says by itself, so nothing is read twice. */
export function overSteps(p: Permission, tier: 'low' | 'medium' | 'high', steps: ReturnType<typeof stepWords>): string | null {
  const line = steps.length === 0 || p.held ? losesLine(p, tier) : reasonParts(p).other;
  return line && steps.some((x) => x.does === line) ? null : line;
}
