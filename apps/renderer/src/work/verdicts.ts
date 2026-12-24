import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { ChatResult } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import type { ReviewRow } from './review';

/*
 * ticket 1960: what a finished result needs said before it is opened: a closing question, failed checks, things left undone. Read from the
 * host's `session.result` (stored rows, no model), once per result. A clean result says nothing here.
 */
export interface Verdict { line: string; failed: boolean; /** Leads the list: it asks something or failed a check. */ first: boolean }

export function verdictOf(r: ChatResult | null): Verdict | null {
  const d = r?.detail;
  if (!d) return null;
  const C = WORK_COLUMN.copy.row;
  const failed = d.checks.filter((c) => !c.ok).length;
  const line = d.question ? C.asks(d.question) : failed > 0 ? C.failed(failed) : d.notDone.length > 0 ? C.notDone(d.notDone.length) : null;
  return line === null ? null : { line, failed: !d.question && failed > 0, first: !!d.question || failed > 0 };
}

/** The ones that ask or failed first; otherwise the order given. */
export function byVerdict(rows: readonly ReviewRow[], verdicts: ReadonlyMap<string, Verdict>): ReviewRow[] {
  return [...rows].sort((a, b) => Number(verdicts.get(b.session.id)?.first ?? false) - Number(verdicts.get(a.session.id)?.first ?? false));
}

const NONE: ReadonlyMap<string, Verdict> = new Map();

export function useReviewVerdicts(rows: readonly ReviewRow[]): ReadonlyMap<string, Verdict> {
  const client = useClient();
  const [got, setGot] = useState<ReadonlyMap<string, { at: number; verdict: Verdict | null }>>(new Map());
  const key = rows.map((r) => `${r.session.id}:${r.at}`).join(' ');
  useEffect(() => {
    let live = true;
    for (const r of rows) {
      const id = r.session.id;
      if (got.get(id)?.at === r.at) continue;
      // A failed read keeps the row's plain line; it is asked again when the list changes.
      client.call('session.result', { id, detail: true }).then((result) => { if (live) setGot((m) => new Map(m).set(id, { at: r.at, verdict: verdictOf(result) })); }, () => undefined);
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `rows` by value
  }, [client, key]);
  if (got.size === 0) return NONE;
  const out = new Map<string, Verdict>();
  for (const r of rows) { const had = got.get(r.session.id); if (had?.at === r.at && had.verdict) out.set(r.session.id, had.verdict); }
  return out;
}
