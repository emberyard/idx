import { BACKGROUND_REPLY, TASK_END_ROWS, type TaskEndVerb } from '#config';
import type { NoticePart } from './timeline';

/**
 * ticket 1495: what a background task's end notice says, read from the notice the adapter wrote (`Background task <verb>`,
 * tone error = failed) and the CLI's own note. A stopped task never reads as finished.
 */
export interface TaskEnd { verb: TaskEndVerb; name: string | null; agent: boolean; orphan: boolean; /** The adapter's unnamed title ("Background task stopped"): the row may name it. A titled notice keeps its own words. */ generic: boolean }

export function taskEnd(p: NoticePart): TaskEnd {
  const title = p.title.toLowerCase();
  const verb: TaskEndVerb = p.tone === 'error' || title.endsWith('failed') ? 'failed' : title.endsWith('stopped') ? 'stopped' : 'finished';
  const d = p.detail?.trim() ?? '';
  const name = TASK_END_ROWS.namePattern.exec(d)?.[1]?.trim() || null;
  return { verb, name, agent: p.agent === true || TASK_END_ROWS.agentPattern.test(d), orphan: p.orphan === true || TASK_END_ROWS.orphanNote.test(d), generic: TASK_END_ROWS.genericTitle.test(p.title) };
}

/** ticket 926: a finished background task whose summary is a reply written for the person (not a one-line status). */
export const isReplyText = (d: string | undefined): boolean => d !== undefined && (d.length >= BACKGROUND_REPLY.minChars || d.includes('\n'));

/** A task end that can join a group: a status line, not a reply (a reply keeps its own row). */
export const isGroupableEnd = (p: NoticePart): boolean => p.kind === 'task_done' && TASK_END_ROWS.genericTitle.test(p.title) && !isReplyText(p.detail?.trim() || undefined);

/** The one-line title of a group of task ends ("7 background agents stopped when the chat restarted"). */
export function groupTitle(parts: readonly NoticePart[]): string {
  const ends = parts.map(taskEnd);
  const verbs = new Set(ends.map((e) => e.verb));
  const verb = verbs.size === 1 ? [...verbs][0]! : 'ended';
  const noun = ends.every((e) => e.agent) ? 'agents' : 'tasks';
  return TASK_END_ROWS.title(parts.length, noun, verb, ends.every((e) => e.orphan));
}

/** The group's names, in order, for the folded row ("A, B, C +4 more"); names it cannot read are left out. */
export function groupNames(names: readonly (string | null)[]): string {
  const known = names.filter((n): n is string => !!n);
  const shown = known.slice(0, TASK_END_ROWS.namesShown).join(', ');
  return known.length > TASK_END_ROWS.namesShown ? `${shown} ${TASK_END_ROWS.more(known.length - TASK_END_ROWS.namesShown)}` : shown;
}

/** The CLI's note without the task's name it starts with ("completed (exit code 0)"), so a named row does not say the name twice. */
export function noteRest(detail: string): string {
  const m = TASK_END_ROWS.namePattern.exec(detail);
  return m ? detail.slice(m[0].length).trim() || detail : detail;
}
