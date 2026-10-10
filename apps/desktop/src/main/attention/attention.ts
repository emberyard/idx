import { PRODUCT_NAME } from '@idx/protocol/config-desktop';
import type { AttentionItem, AttentionKind } from '../host/host-api';

const NEEDS_YOU: ReadonlySet<AttentionKind> = new Set<AttentionKind>(['permission', 'question', 'error']);
const BADGE_MAX = 99;

export function badgeCount(items: readonly AttentionItem[]): number {
  return new Set(items.filter((i) => NEEDS_YOU.has(i.kind)).map((i) => i.sessionId)).size;
}

export function badgeText(n: number): string {
  if (n <= 0) return '';
  return n > BADGE_MAX ? `${BADGE_MAX}+` : String(n);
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

export function notificationCopy(item: AttentionItem, projectName?: string): { title: string; body: string } {
  return { title: projectName ?? PRODUCT_NAME, body: BODY[item.kind] };
}
