import type { ChatResult } from '@idx/protocol/schemas';

export type NextAction = { kind: 'reply'; question: string } | { kind: 'review' } | { kind: 'done' };

/**
 * The one next step under a finished result: answer the question the reply ended on, else look at the files when a diff exists,
 * else nothing is waiting. Rules only. The same decision the web phone uses (`apps/phone/src/v2.ts`).
 */
export function nextAction(r: Pick<ChatResult, 'files' | 'summaryId' | 'detail' | 'outcome'>): NextAction {
  if (r.detail?.question) return { kind: 'reply', question: r.detail.question };
  if (r.outcome === 'done' && r.files.count > 0 && r.files.diff && r.summaryId) return { kind: 'review' };
  return { kind: 'done' };
}
