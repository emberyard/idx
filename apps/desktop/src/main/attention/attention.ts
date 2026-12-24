import { DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, PRODUCT_NAME, URGENT_ATTENTION_KINDS, ATTENTION, FINISH_NOTICE } from '@idx/protocol/config';
import { DOCK_BADGE_MAX } from '@idx/protocol/config-desktop';
import { hideSecrets } from '@idx/protocol/secret-mask';
import type { AttentionItem, AttentionKind } from '../host/host-api';

const NEEDS_YOU: ReadonlySet<AttentionKind> = new Set<AttentionKind>(URGENT_ATTENTION_KINDS);

/** IDX-636: the chats the host says need you (approve, answer, error), one per chat. A finished reply never counts. */
export function hostNeedsYouIds(items: readonly AttentionItem[]): Set<string> {
  return new Set(items.filter((i) => NEEDS_YOU.has(i.kind)).map((i) => i.sessionId));
}

/**
 * IDX-636: what the Dock badge counts: the renderer's Needs you list (`needsYouList`: approve, answer, error, Stuck, Failing), one per chat,
 * as each window reported it (the union, so a window that has not caught up never hides a chat). With no window reporting (none open
 * yet, or all closed) the host's needs-you items stand in. A finished reply never counts.
 */
export function badgeCount(items: readonly AttentionItem[], reported?: Iterable<readonly string[]>): number {
  const lists = reported ? [...reported] : [];
  if (lists.length === 0) return hostNeedsYouIds(items).size;
  return new Set(lists.flat()).size;
}

export function badgeText(n: number): string {
  if (n <= 0) return '';
  return n > DOCK_BADGE_MAX ? `${DOCK_BADGE_MAX}+` : String(n);
}

const key = (i: AttentionItem): string => `${i.sessionId}|${i.kind}|${String(i.since)}`;

export function newAttention(prev: readonly AttentionItem[], next: readonly AttentionItem[]): AttentionItem[] {
  const seen = new Set(prev.map(key));
  return next.filter((i) => !seen.has(key(i)));
}

const BODY: Record<AttentionKind, string> = {
  permission: 'Needs your permission to continue',
  question: 'Has a question for you',
  error: 'Failed',
  done: 'Finished',
};

/** IDX-1883: a notice's title: the project, and the chat when it says something more ("Site · Fix login", never "Site: Site"). */
export function noticeTitle(projectName: string | undefined, chatTitle: string | undefined, appName: string = PRODUCT_NAME): string {
  const project = projectName ?? appName;
  const t = chatTitle?.trim();
  if (!t || t === DEFAULT_SESSION_TITLE || LEGACY_DEFAULT_SESSION_TITLES.includes(t) || t === project) return project;
  return `${project}${FINISH_NOTICE.titleJoin}${t.length > ATTENTION.titleMax ? `${t.slice(0, ATTENTION.titleMax - 1)}…` : t}`;
}

/**
 * `detail` (a permission's tool + command) replaces the generic body, so Allow once is never blind. IDX-403: an item that carries its own
 * line (a failed background job) says that line, not the generic "Stopped with an error" (the chat did not stop).
 */
export function notificationCopy(item: AttentionItem, projectName?: string, detail?: string, appName: string = PRODUCT_NAME, chatTitle?: string): { title: string; body: string } {
  const body = detail ? `Needs your permission: ${detail}` : item.summary?.trim() ? hideSecrets(item.summary.trim()) : BODY[item.kind];
  return { title: noticeTitle(projectName, chatTitle, appName), body };
}

const LINE_MAX = ATTENTION.permissionLineMax;
/** "Bash: pnpm test" / "Edit: /p/a.ts" / "WebFetch", at most LINE_MAX characters. */
export function permissionLine(p: { tool: string; input: unknown }): string {
  const i = typeof p.input === 'object' && p.input !== null ? (p.input as Record<string, unknown>) : {};
  const what = [i['command'], i['file_path'], i['url'], i['path']].find((v): v is string => typeof v === 'string' && v.length > 0);
  const line = what ? `${p.tool}: ${hideSecrets(what, { card: true }).replace(/\s+/g, ' ')}` : p.tool; // ticket 1909: Allow stands beside it
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
}

const DOCK_KIND: Record<AttentionKind, string> = {
  permission: 'needs your permission', question: 'has a question', error: 'stopped with an error', done: 'finished',
};
export interface DockEntry { sessionId: string; projectId: string; label: string }
/**
 * Dock menu rows: each session waiting on you once, oldest first, as "<project> — <session title>" so two waiting
 * sessions of one project are told apart. Without a known title the reason stands in.
 */
export function dockEntries(items: readonly AttentionItem[], projectName: (id: string) => string | undefined, sessionTitle: (id: string) => string | undefined = () => undefined, appName: string = PRODUCT_NAME): DockEntry[] {
  const seen = new Set<string>();
  return [...items].filter((i) => NEEDS_YOU.has(i.kind)).sort((x, y) => Number(x.since) - Number(y.since)).flatMap((i) => {
    if (seen.has(i.sessionId)) return [];
    seen.add(i.sessionId);
    return [{ sessionId: i.sessionId, projectId: i.projectId, label: `${projectName(i.projectId) ?? appName} — ${sessionTitle(i.sessionId)?.trim() || DOCK_KIND[i.kind]}` }];
  });
}

export const NOTIFY_ACTION = { allow: 'Allow', deny: 'Deny', open: 'Open' } as const;
