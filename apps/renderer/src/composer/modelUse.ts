import { MODEL_MENU, MODELS } from '#config';
import type { Message, Session } from '../host/rpc';
import type { ModelRow } from './models';

/** Honest use of one model: a reply only when a turn's usage named it; a chat only when that chat really ran. */
export interface ModelStat {
  replies: number;
  chats: number;
  /** Newest turn (or, if the transcript is not loaded, the session's last activity). 0 = unknown. */
  lastAt: number;
  inProject: boolean;
}

const empty = (): ModelStat => ({ replies: 0, chats: 0, lastAt: 0, inProject: false });

/**
 * Tallies models from sessions already in memory. A loaded transcript counts the model on each usage part.
 * A chat whose transcript is not loaded counts once, on the model the session records, only when the session
 * has real activity. A draft model is not a use.
 */
export function tallyModelUse(
  sessions: Record<string, Session | undefined>,
  messages: Record<string, readonly Message[] | undefined>,
  projectId: string | null,
): Map<string, ModelStat> {
  const map = new Map<string, ModelStat>();
  const add = (id: string, bit: { reply?: boolean; chat?: boolean; at?: number; project?: boolean }) => {
    const cur = map.get(id) ?? empty();
    map.set(id, {
      replies: cur.replies + (bit.reply ? 1 : 0),
      chats: cur.chats + (bit.chat ? 1 : 0),
      lastAt: Math.max(cur.lastAt, bit.at ?? 0),
      inProject: cur.inProject || bit.project === true,
    });
  };
  for (const s of Object.values(sessions)) {
    if (!s) continue;
    const here = projectId !== null && s.projectId === projectId;
    const loaded = messages[s.id];
    if (loaded && loaded.length > 0) {
      const seen = new Set<string>();
      for (const m of loaded) {
        for (const p of m.parts) {
          if (p.type !== 'usage' || !p.model) continue;
          const first = !seen.has(p.model);
          if (first) seen.add(p.model);
          add(p.model, { reply: true, chat: first, at: m.ts, project: here });
        }
      }
      continue;
    }
    if (s.lastActivityAt !== undefined && s.model) add(s.model, { chat: true, at: s.lastActivityAt, project: here });
  }
  return map;
}

export type ModelSort = 'recent' | 'most' | 'az';

export function quietCount(stat: ModelStat | undefined): string | undefined {
  if (!stat) return undefined;
  if (stat.replies > 0) return MODEL_MENU.copy.replyCount(stat.replies);
  if (stat.chats > 0) return MODEL_MENU.copy.chatCount(stat.chats);
  return undefined;
}

/** Recent ids: this project's uses first, then newest. Capped. */
export function recentIds(stats: Map<string, ModelStat>, extra: readonly string[] = []): string[] {
  const ranked = [...stats.entries()]
    .filter(([, s]) => s.lastAt > 0)
    .sort((a, b) => Number(b[1].inProject) - Number(a[1].inProject) || b[1].lastAt - a[1].lastAt)
    .map(([id]) => id);
  const out: string[] = [];
  for (const id of [...ranked, ...extra]) {
    if (out.includes(id)) continue;
    out.push(id);
    if (out.length >= MODEL_MENU.copy.recentMax) break;
  }
  return out;
}

export function mostUsedIds(stats: Map<string, ModelStat>): string[] {
  return [...stats.entries()]
    .filter(([, s]) => s.replies > 0 || s.chats > 0)
    .sort((a, b) => b[1].replies - a[1].replies || b[1].chats - a[1].chats || b[1].lastAt - a[1].lastAt)
    .map(([id]) => id);
}

/** Provider segment of an any-provider id (`openrouter/anthropic/x`), else the chat agent's own name. */
export function modelProviderGroup(id: string, fallback: string): string {
  const parts = id.split('/').filter((p) => p.length > 0);
  return parts.length >= 2 ? parts[0]! : fallback;
}

export interface ModelSection { id: string; label: string; rows: ModelRow[] }

export function modelSections(
  rows: readonly ModelRow[],
  providerLabel: string,
  stats: Map<string, ModelStat>,
  sort: ModelSort,
  pinned: readonly string[],
  recentExtra: readonly string[],
  lead: readonly ModelRow[] = [],
): ModelSection[] {
  const byId = new Map(rows.map((r) => [r.value, r]));
  const take = (ids: readonly string[]): ModelRow[] => ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
  const pinnedRows = take(pinned);
  const pinnedIds = new Set(pinnedRows.map((r) => r.value));
  const customRows = rows.filter((r) => r.custom);
  const customIds = new Set(customRows.map((r) => r.value));
  // A model is one row. Pinned wins. The active sort keeps Recent or Most used; the other section skips those ids.
  let recentRows = take(recentIds(stats, recentExtra)).filter((r) => !customIds.has(r.value) && !pinnedIds.has(r.value));
  let mostRows = take(mostUsedIds(stats)).filter((r) => !customIds.has(r.value) && !pinnedIds.has(r.value));
  if (sort === 'most') {
    const shown = new Set(mostRows.map((r) => r.value));
    recentRows = recentRows.filter((r) => !shown.has(r.value));
  } else {
    const shown = new Set(recentRows.map((r) => r.value));
    mostRows = mostRows.filter((r) => !shown.has(r.value));
  }
  const used = new Set<string>([...pinnedRows, ...recentRows, ...mostRows, ...customRows].map((r) => r.value));
  const sections: ModelSection[] = [];
  const push = (id: string, label: string, list: ModelRow[]) => { if (list.length > 0) sections.push({ id, label, rows: list }); };
  push('pinned', MODEL_MENU.copy.pinned, pinnedRows);
  const here = recentRows.filter((r) => stats.get(r.value)?.inProject);
  const elsewhere = recentRows.filter((r) => !stats.get(r.value)?.inProject);
  if (sort === 'most') {
    push('most', MODEL_MENU.copy.mostUsed, mostRows);
    push('recent-here', MODEL_MENU.copy.recentHere, here);
    push('recent', MODEL_MENU.copy.recent, elsewhere);
  } else if (sort === 'recent') {
    push('recent-here', MODEL_MENU.copy.recentHere, here);
    push('recent', MODEL_MENU.copy.recent, elsewhere);
    push('most', MODEL_MENU.copy.mostUsed, mostRows);
  }
  push('custom', MODELS.custom.menuLabel, customRows);
  const leadRows = lead.filter((r) => !r.custom && !used.has(r.value));
  if (sort !== 'az') push('latest', MODEL_MENU.copy.latest, leadRows);
  for (const r of leadRows) used.add(r.value);
  const rest = rows.filter((r) => !r.custom && !used.has(r.value));
  if (sort === 'az') {
    const alpha = [...rest].sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
    push('all', MODEL_MENU.copy.byProvider, alpha);
    return sections;
  }
  if (rest.some((r) => r.billing !== undefined)) {
    push('included', MODELS.cursorGroups.included, rest.filter((r) => r.billing === 'included'));
    push('billed', MODELS.cursorGroups.billed, rest.filter((r) => r.billing !== 'included'));
    return sections;
  }
  const groups = new Map<string, ModelRow[]>();
  for (const r of rest) {
    const key = modelProviderGroup(r.value, providerLabel);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, list] of groups) push(`p:${key}`, key, list);
  return sections;
}
