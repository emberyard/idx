import { CODE_FOLD, DETAIL_LEVEL, type DetailLevelId } from '#config';
import { createContext, useContext } from 'react';
import { foldMemory, useFoldLevel } from '../store/foldMemory';
import { usePrefs } from '../theme/prefs';
import { noticeDetail } from './AgentActivity';
import { fencedCodeIds } from './codeFold';
import type { TimelineItem } from './timeline';
import { toast } from '../ui/Toast';

/**
 * ticket 247 Detail level. The level is the baseline for every fold's default (the user's own clicks, remembered per chat, are
 * exceptions on top). Failed steps stay open at every level: errors never hide.
 */
export type FoldKind = 'work' | 'thinking' | 'tool' | 'notice' | 'agent' | 'report' | 'code' | 'shell';

export function foldDefaultOpen(kind: FoldKind, level: DetailLevelId, o: { failed?: boolean; edit?: boolean } = {}): boolean {
  if (kind === 'tool' && o.failed) return true;
  // ticket 357: a command the person ran themselves: its output is what they asked for. Open at Normal and Everything (a failed one at every level); Summary keeps the header only.
  if (kind === 'shell') return o.failed === true || level !== 'summary';
  if (level === 'everything') return true;
  if (level === 'normal' && kind === 'tool') return o.edit === true;
  return false;
}

/** Summary keeps thinking out of the way inside an opened block (a block that is only thinking still shows it). */
export const hidesThinking = (level: DetailLevelId): boolean => level === 'summary';

export const DetailLevelContext = createContext<DetailLevelId>(DETAIL_LEVEL.default);
/** ticket 1877: a failed step kept in view beside a closed turn is one line, not its whole output. */
export const QuietFailuresContext = createContext(false);
/**
 * ticket 1895, 2068: inside an opened turn each run of steps (the running one too) lists its steps at once: one click on the turn shows
 * them, never a second summary to open. `thoughts` = the turn holds only thinking, so its text is shown, not folded; null = not in an opened turn.
 */
export const OpenTurnContext = createContext<'steps' | 'thoughts' | null>(null);
/** The level in force for the transcript below. */
export const useDetailLevelInForce = (): DetailLevelId => useContext(DetailLevelContext);
/** A fold's default at the level in force. */
export function useFoldDefault(kind: FoldKind, o: { failed?: boolean; edit?: boolean } = {}): boolean {
  const quietFailures = useContext(QuietFailuresContext);
  const open = foldDefaultOpen(kind, useContext(DetailLevelContext), o);
  return quietFailures && o.failed ? false : open;
}

/** The level for a chat: its own, else the Settings default; and where it came from. */
export function useChatDetailLevel(sessionId: string | null): { level: DetailLevelId; own: boolean } {
  const own = useFoldLevel(sessionId);
  const def = usePrefs((p) => p.detailLevel);
  return { level: own ?? def, own: own !== undefined };
}

export function chatDetailLevel(sessionId: string): DetailLevelId {
  return foldMemory.level(sessionId) ?? usePrefs.getState().detailLevel;
}

/** Every fold of a chat, by stable id (the ids the components use), for Expand all / Collapse all and the count. */
export function foldIdsOf(items: readonly TimelineItem[]): string[] {
  const ids: string[] = [];
  const entries = (base: string, list: readonly { kind: string; text?: string; call?: { id: string } }[]) => list.forEach((e, i) => {
    if (e.kind === 'tool' && e.call) ids.push(e.call.id);
    else if (e.kind === 'thinking' && (e.text ?? '').trim() !== '') ids.push(`${base}:thinking:${i}`);
  });
  for (const item of items) {
    if (item.kind === 'work') { if (item.entries.length > 0) { ids.push(item.id); entries(item.id, item.entries); ids.push(`calm-${item.id}`); } }
    // ticket 258: a sub-agent is a chip; its steps live in Details (their folds keep these ids).
    else if (item.kind === 'agent') entries(item.id, item.steps);
    // ticket 253: a long code block in an answer is a fold too (Expand all / Collapse all reach it). ticket 940: an answer shown in full
    // folds only very long blocks.
    else if (item.kind === 'text') ids.push(...fencedCodeIds(item.text, item.answer && usePrefs.getState().showLongAnswersInFull ? CODE_FOLD.answerMinLines : CODE_FOLD.minLines));
    else if (item.kind === 'shell') ids.push(item.id);
    else if (item.kind === 'notice') {
      const group = item.group && item.group.length > 1 ? item.group : null;
      if (group) { ids.push(item.id); group.forEach((p, i) => { if (noticeDetail(p)) ids.push(`${item.id}:${i}`); }); }
      // ticket 1856: an allowed Run-without-asking line keeps its note closed (a click opens it); Expand all never turns every step into a wall of notes.
      else if (item.part.bypassRan === undefined && item.part.kind !== 'rewind' && item.part.kind !== 'stopped' && item.part.kind !== 'restarted' && !item.part.fresh && noticeDetail(item.part)) ids.push(item.id);
    }
  }
  return ids;
}

/** Pick a level for a chat (null = the Settings default). Resets the chat's own folds; one toast with Undo. */
export function setChatDetailLevel(sessionId: string, level: DetailLevelId | null): void {
  const prev = foldMemory.setLevel(sessionId, level);
  const shown = level ?? usePrefs.getState().detailLevel;
  toast({
    title: level ? DETAIL_LEVEL.copy.toast(DETAIL_LEVEL.labels[shown]) : DETAIL_LEVEL.copy.toastDefault(DETAIL_LEVEL.labels[shown]),
    ...(Object.keys(prev.open).length > 0 ? { description: DETAIL_LEVEL.copy.resetNote } : {}),
    action: { label: DETAIL_LEVEL.copy.undo, onClick: () => foldMemory.restoreAll(sessionId, prev) },
  });
}

/** The shortcut / palette step: the next level, kept for this chat. */
export function cycleChatDetailLevel(sessionId: string): DetailLevelId {
  const order = DETAIL_LEVEL.cycle;
  const next = order[(order.indexOf(chatDetailLevel(sessionId)) + 1) % order.length]!;
  setChatDetailLevel(sessionId, next);
  return next;
}

/** Open or close every fold of the chat by hand (reversible with the opposite action; never output beyond its preview). */
export function setAllFolds(sessionId: string, items: readonly TimelineItem[], open: boolean): void {
  foldMemory.setMany(sessionId, foldIdsOf(items), open);
}
