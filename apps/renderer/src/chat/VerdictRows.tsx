import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { Check, CircleDashed, FileDiff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChatResult } from '@idx/protocol/schemas';
import { cn } from '../lib/cn';
import { useClient, useIdx } from '../store/context';
import { Button, Truncate } from '../ui';

const C = CALM_SCREEN.copy;
const MAX = CALM_SCREEN.card.maxNotDone;
const line = 'flex min-h-control-sm min-w-0 items-center gap-2 px-2';

const seen = new WeakMap<object, ChatResult | null>();

/** ticket 1903: the last finished answer's result with its checks, read once when a turn ends; null while a turn runs or before the host answered. */
export function useAnswerResult(sessionId: string, turn: string): { loaded: boolean; result: ChatResult | null } {
  const client = useClient();
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  // The turn's row changes when files found on disk join its list: read again. The last answer for this row is drawn at once on a remount.
  const row = useIdx((s) => s.messages[sessionId]?.findLast((m) => m.id === turn));
  const [got, setGot] = useState<{ sessionId: string; turn: string; result: ChatResult | null } | null>(() => { const had = row ? seen.get(row) : undefined; return had === undefined ? null : { sessionId, turn, result: had }; });
  useEffect(() => {
    if (turn === '' || working) return undefined;
    let live = true;
    client.call('session.result', { id: sessionId, detail: true }).then((result) => { if (row) seen.set(row, result); if (live) setGot({ sessionId, turn, result }); }, () => { if (live) setGot({ sessionId, turn, result: null }); });
    return () => { live = false; };
  }, [client, sessionId, turn, row, working]);
  // The answer before this one says nothing about the turn that runs now.
  return !working && got?.turn === turn && got.sessionId === sessionId ? { loaded: true, result: got.result } : { loaded: false, result: null };
}

/**
 * ticket 1903: a finished answer's result in one look, in the hover look from the work column: which checks ran and how each ended, how much it
 * changed, and what it says it did not do. In the chat itself this stands over the answer (`AnswerProof`, ticket 1918).
 */
export function Verdict({ r, onFiles }: { r: ChatResult | null; onFiles?: () => void }) {
  const [all, setAll] = useState(false);
  const checks = r?.detail?.checks ?? [];
  const unproven = r?.detail?.unproven ?? [];
  const notDone = r?.detail?.notDone ?? [];
  const files = r && r.files.count > 0 && r.files.add + r.files.del > 0 ? r.files : null;
  if (checks.length === 0 && unproven.length === 0 && notDone.length === 0 && !files) return null;
  const shown = all ? notDone : notDone.slice(0, MAX);
  return (
    <div data-facts-verdict className="flex min-w-0 flex-col">
      {files ? (
        <Button look="text" variant="quiet" size="sm" data-facts-answer-files disabled={!onFiles} onClick={onFiles} className="min-w-0 justify-start gap-2 text-meta font-normal text-muted-foreground">
          <FileDiff aria-hidden className="size-icon-sm shrink-0" />
          <span className="flex-1 text-left">{C.lastAnswer}</span>
          <span className="tabular-nums text-foreground">{C.answerFiles(files.count)}</span>
          <span className="tabular-nums text-success-foreground">+{files.add}</span>
          <span className="tabular-nums text-diff-del">{'\u2212'}{files.del}</span>
        </Button>
      ) : null}
      {checks.length > 0 ? (
        <div data-facts-checks className={cn(line, 'flex-wrap gap-x-3')}>
          {checks.map((c) => (
            <span key={c.id} role="img" data-check={c.id} data-ok={c.ok} aria-label={c.ok ? C.checkOk(c.label) : C.checkFailed(c.label)} className={cn('inline-flex items-center gap-1', c.ok ? 'text-foreground' : 'text-danger-text')}>
              {c.ok ? <Check aria-hidden className="size-icon-sm text-success-foreground" /> : <X aria-hidden className="size-icon-sm" />}{c.label}
            </span>
          ))}
        </div>
      ) : null}
      {unproven.map((c) => (
        <div key={c.id} data-check={c.id} data-state={c.state} className={cn(line, 'text-muted-foreground')}><CircleDashed aria-hidden className="size-icon-sm shrink-0" />{C.checkUnproven(c.label, c.state)}</div>
      ))}
      {r?.detail && files && checks.length === 0 && unproven.length === 0 ? <div data-facts-no-check className={cn(line, 'text-muted-foreground')}>{C.noCheck}</div> : null}
      {notDone.length > 0 ? (
        <>
          <div className={cn(line, 'text-muted-foreground')}>{C.notDone}</div>
          {shown.map((t) => (
            <div key={t} data-facts-not-done className="flex min-w-0 items-start gap-2 px-2 pb-1 text-foreground">
              <CircleDashed aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={t} lines={2} className="min-w-0 flex-1" />
            </div>
          ))}
          {notDone.length > MAX ? <Button look="text" variant="quiet" size="sm" aria-expanded={all} onClick={() => setAll(!all)} className="justify-start pl-8 text-meta font-normal text-muted-foreground">{all ? C.fewer : C.moreNotDone(notDone.length - MAX)}</Button> : null}
        </>
      ) : null}
    </div>
  );
}
