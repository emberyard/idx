import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { splitSteps } from '@idx/protocol/command-steps';
import { commandTitle, titleInPlace } from '@idx/protocol/command-title';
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

/** The request's title. "Throw away changes and 2 more steps" becomes "Throw away changes, delete build folders and delete untracked files". */
export function outcomeTitle(command: string, place: string | null | undefined, ctx: JudgeContext | null, held: readonly string[] = []): string {
  const title = commandTitle(command, ctx, held);
  const placed = titleInPlace(title, command, place, ctx);
  const more = / and (\d+) more steps?$/.exec(title);
  if (!more || Number(more[1]) + 1 > MOST) return placed;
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
  if (at < 0 || rest.length !== Number(more[1]) + 1 || rest.includes(T.command)) return placed;
  const words = [...new Set([lead, ...rest.filter((_, i) => i !== at)])].map((w, i) => (i === 0 ? w : w.charAt(0).toLowerCase() + w.slice(1)));
  const joined = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return placed === title ? joined : T.inPlace(joined, place!);
}

/** The word on Allow: what it lets happen, only for a request that does one known thing (`title` as `outcomeTitle` gave it). */
export function allowWordFor(title: string, place?: string | null): string {
  const suffix = place ? T.inPlace('', place) : '';
  const plain = suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  // ticket 2032: a title that names the branch is still a force push.
  const known = plain.startsWith(T.forcePushTo('')) && !plain.includes(' and ') ? T.forcePush : plain;
  return PHONE_WORK.copy.allowWords[known] ?? PHONE_WORDS.buttons.allow;
}

/** "Always allow" says how long it lasts once: true when the button's own words ("For this chat: ...") already say the line under it. */
export function saysScope(a: { label: string; hint: string }): boolean {
  return a.hint === APPROVAL_CARD.copy.alwaysHintChat && a.label.startsWith(`${APPROVAL_CARD.copy.chatPatterns('', 0).split(':')[0]}:`);
}
