import { AGENT_RUNS, LIMIT_REACHED } from '#config';
import { Copy } from 'lucide-react';
import { LimitResume } from '../accounts/LimitStopped';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { Button } from '../ui';
import type { AgentRun } from './runs';

/** The plain reason a run did not finish, from what the chat holds: the rule's name and its own message, the error, the limit, or the request it waits on. */
export function ReasonBox({ run, sessionId }: { run: AgentRun; sessionId: string }) {
  const r = run.reason;
  if (!r) return null;
  const tone = r.kind === 'asks' ? 'bg-attn-surface' : r.kind === 'rule' ? 'bg-well' : 'bg-danger-surface';
  return (
    <div data-run-reason={r.kind} className={cn('flex flex-col gap-2 rounded-xl px-3.5 py-3 type-ui text-foreground', tone)}>
      {r.kind === 'rule' ? (
        <>
          <p>{AGENT_RUNS.run.neverStarted(r.block.file)}</p>
          {r.block.message ? <div><p className="type-caption text-muted-foreground">{AGENT_RUNS.run.ruleSays}</p><p className="wrap-anywhere text-muted-foreground">{r.block.message}</p></div> : null}
          {r.block.message ? <div className="flex gap-2"><Button size="sm" variant="secondary" data-action="copy-rule" onClick={() => void copyText(r.block.message, 'the rule’s message')}><Copy />{AGENT_RUNS.run.copyRule}</Button></div> : null}
        </>
      ) : r.kind === 'limit' ? (
        <p className="flex flex-wrap items-center gap-2">{LIMIT_REACHED.copy.stopped(r.name)} <LimitResume sessionId={sessionId} /></p>
      ) : r.kind === 'failed' ? (
        <><p>{AGENT_RUNS.run.failed}</p>{r.text ? <p className="wrap-anywhere text-muted-foreground">{r.text}</p> : null}</>
      ) : r.kind === 'asks' ? (
        <><p>{AGENT_RUNS.run.asking}</p><p className="wrap-anywhere text-muted-foreground">{r.what}</p></>
      ) : <p>{AGENT_RUNS.run.stopped}</p>}
    </div>
  );
}

