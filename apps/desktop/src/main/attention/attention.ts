import { ATTENTION, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, PRODUCT_NAME, URGENT_ATTENTION_KINDS } from '@idx/protocol/config';
import { DOCK_BADGE_MAX } from '@idx/protocol/config-desktop';
import type { AttentionItem, AttentionKind } from '../host/host-api';

const NEEDS_YOU: ReadonlySet<AttentionKind> = new Set<AttentionKind>(URGENT_ATTENTION_KINDS);

/** IDX-416: what the Dock badge counts: chats that need you plus finished replies you have not looked at (one count per chat). */
export function badgeCount(items: readonly AttentionItem[]): number {
  return new Set(items.map((i) => i.sessionId)).size;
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
  error: 'Stopped with an error',
  done: 'Finished',
};

/** `detail` (a permission's tool + command) replaces the generic body, so Allow once is never blind. */
export function notificationCopy(item: AttentionItem, projectName?: string, detail?: string, appName: string = PRODUCT_NAME, chatTitle?: string): { title: string; body: string } {
  const body = detail ? `Needs your permission: ${detail}` : BODY[item.kind];
  // IDX-416: two terminal chats of one project must be told apart: the chat's title leads the line.
  const t = chatTitle?.trim();
  const named = t && t !== DEFAULT_SESSION_TITLE && !LEGACY_DEFAULT_SESSION_TITLES.includes(t) ? t : undefined;
  return { title: projectName ?? appName, body: named ? `${named.length > TITLE_MAX ? `${named.slice(0, TITLE_MAX - 1)}…` : named}: ${body}` : body };
}
const TITLE_MAX = 48;

const LINE_MAX = ATTENTION.permissionLineMax;
/** "Bash: pnpm test" / "Edit: /p/a.ts" / "WebFetch", at most LINE_MAX characters. */
export function permissionLine(p: { tool: string; input: unknown }): string {
  const i = typeof p.input === 'object' && p.input !== null ? (p.input as Record<string, unknown>) : {};
  const what = [i['command'], i['file_path'], i['url'], i['path']].find((v): v is string => typeof v === 'string' && v.length > 0);
  const line = what ? `${p.tool}: ${what.replace(/\s+/g, ' ')}` : p.tool;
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

export const NOTIFY_ACTION = { allowOnce: 'Allow once', open: 'Open' } as const;
