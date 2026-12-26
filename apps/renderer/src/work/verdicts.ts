import { WORDS } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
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
export function byVerdict(rows: readonly ReviewRow[], results: ReadonlyMap<string, ChatResult>): ReviewRow[] {
  const first = (r: ReviewRow): number => Number(verdictOf(results.get(r.session.id) ?? null)?.first ?? false);
  return [...rows].sort((a, b) => first(b) - first(a));
}

/** What was checked, in a word or two for a row's end, with every check for its hover text. Null = the host has not said. */
export interface Checked { state: 'pass' | 'fail' | 'open' | 'none'; word: string; all: string }
export function checkedOf(r: ChatResult | null): Checked | null {
  const d = r?.detail;
  if (!r || !d) return null;
  const C = CALM_SCREEN.copy;
  const unproven = d.unproven ?? [];
  const all = [...d.checks.map((c) => (c.ok ? C.checkOk(c.label) : C.checkFailed(c.label))), ...unproven.map((c) => C.checkUnproven(c.label, c.state))].join(' · ');
  const failed = d.checks.filter((c) => !c.ok);
  if (failed.length > 0) return { state: 'fail', word: failed.length === 1 ? C.checkFailed(failed[0]!.label) : WORK_COLUMN.copy.row.failed(failed.length), all };
  if (unproven.length > 0) return { state: 'open', word: C.checkUnproven(unproven[0]!.label, unproven[0]!.state), all };
  if (d.checks.length > 0) return { state: 'pass', word: C.checkOk((d.checks.find((c) => /test/i.test(c.label)) ?? d.checks[0]!).label), all };
  // Files may have changed that nobody reported (snapshots of the turn exist, or none show that nothing did): nothing is said.
  if (r.files.count === 0 && (r.files.diff || r.files.unsure)) return null;
  return r.files.count > 0 ? { state: 'open', word: WORDS.result.noTests, all } : { state: 'none', word: WORDS.result.noChanges, all };
}

/** Nothing to look at: it changed no file, ran no check, asks nothing and left nothing undone. A result the host has not read yet is never one. */
export const isQuietResult = (r: ChatResult | null): boolean => checkedOf(r)?.state === 'none' && verdictOf(r) === null;

const NONE: ReadonlyMap<string, ChatResult> = new Map();

/** What the last Inbox read, so the page does not fold its rows again each time it opens. Only the results still listed are kept. */
let kept: ReadonlyMap<string, { at: number; result: ChatResult | null }> = new Map();

/** The host's own reading of each result, once per result and only when its files are known; one it could not give is missing here, never empty. */
export function useReviewResults(rows: readonly ReviewRow[]): ReadonlyMap<string, ChatResult> {
  const client = useClient();
  const [got, setGot] = useState(() => kept);
  const key = rows.map((r) => `${r.session.id}:${r.at}`).join(' ');
  useEffect(() => {
    let live = true;
    for (const r of rows) {
      const id = r.session.id;
      if (got.get(id)?.at === r.at) continue;
      // A failed read keeps the row's plain line; it is asked again when the list changes.
      client.call('session.result', { id, detail: true, settled: true }).then((result) => { if (live) setGot((m) => new Map(m).set(id, { at: r.at, result })); }, () => undefined);
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `rows` by value
  }, [client, key]);
  useEffect(() => { kept = new Map([...got].filter(([id]) => rows.some((r) => r.session.id === id))); });
  if (got.size === 0) return NONE;
  const out = new Map<string, ChatResult>();
  for (const r of rows) { const had = got.get(r.session.id); if (had?.at === r.at && had.result) out.set(r.session.id, had.result); }
  return out;
}
