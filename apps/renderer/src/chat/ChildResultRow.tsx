import { plainError } from '../lib/plainError';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { withoutBrief } from '@idx/protocol/lead-brief';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import type { NoticePart } from '@idx/protocol/schemas';
import { GitBranch } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { LazyMarkdown as Markdown } from './LazyMarkdown';

const C = ORCHESTRATION.copy;

/**
 * ticket 729: the summary card a finished child leaves in its main chat: the child's own last answer, quoted, the number of files it changed
 * and Open. The line that tells the lead agent to treat it as information is for the agent, so it is not drawn here. Quiet: ink,
 * red only for a failure; it never asks for anything.
 */
export function ChildResultRow({ part, sessionId }: { part: NoticePart & { childResult: NonNullable<NoticePart['childResult']> }; sessionId: string }) {
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? '');
  const client = useClient();
  const r = part.childResult;
  const [brought, setBrought] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [offer, setOffer] = useState(false);
  // The card is a saved row: ask the host whether the work was brought in since (also after a restart or an agent did it).
  useEffect(() => {
    if (!r.branch) return;
    let live = true;
    void client.call('orchestration.collect', { childId: r.childId }).then((row) => { if (live && row.result?.broughtIn) setBrought(row.result.broughtIn.files.length); }, () => undefined);
    return () => { live = false; };
  }, [client, r.childId, r.branch]);
  const bring = (asUncommitted = false): void => {
    setBusy(true); setProblem('');
    void client.call('orchestration.bringIn', { childId: r.childId, ...(asUncommitted ? { asUncommitted: true } : {}) }).then(
      (out) => {
        if (out.ok) { setBrought(out.files.length); setOffer(false); }
        else { setProblem(out.message); setOffer(out.offerUncommitted === true); }
      },
      (e: unknown) => { setProblem(plainError(e, C.cardBringFailed)); setOffer(false); },
    ).finally(() => { setBusy(false); });
  };
  // ticket 1329: nothing written for the agent is drawn: the briefing an agent may quote back, and the line that tells the lead agent how to treat the card.
  const shownText = part.detail ? withoutBrief(part.detail) : '';
  const shown = (r.files ?? []).slice(0, C.cardFilesShown);
  const more = r.filesChanged - shown.length;
  const agent = (['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode'] as const).find((k) => k === r.cli);
  return (
    <div data-child-result={r.childId} data-child-outcome={r.outcome} className="transcript-card flex min-w-0 flex-col gap-1 border-border bg-card px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <Truncate text={part.title} data-child-title className={cn('flex-1 text-sm font-normal', r.outcome === 'failed' ? 'text-error-foreground' : 'text-foreground')} />
        {agent ? <CliMark agent={agent} always size="sm" surface="panel" /> : null}
        {r.branch && brought === null && r.filesChanged > 0 ? <Button size="sm" variant="quiet" data-child-bring disabled={busy} onClick={() => bring()}>{busy ? C.cardBringing : C.cardBring}</Button> : null}
        {part.linkSessionId ? <Button size="sm" variant="quiet" data-child-open onClick={() => { void actions.openChat(projectId, part.linkSessionId!); }}>{C.cardOpen}</Button> : null}
      </div>
      {/* ticket 940: the child's answer is an answer: tables, lists and code read as such (it showed as raw markdown with pipes and stars). */}
      {shownText ? <div data-child-text className="min-w-0 text-sm"><Markdown text={shownText} /></div> : null}
      {r.outcome === 'done' || r.filesChanged > 0 ? (
        <p data-child-files className="min-w-0 text-xs text-muted-foreground">
          {r.filesChanged > 0 ? `${C.cardFiles(r.filesChanged)}${shown.length > 0 ? `: ${shown.join(', ')}${more > 0 ? ` ${C.cardMore(more)}` : ''}` : ''}` : C.cardFilesNone}
          {r.branch ? ` · ${C.cardBranch(r.branch)}` : ''}
          {brought !== null ? ` · ${brought > 0 ? C.cardBrought(brought) : C.cardBroughtNone}` : ''}
        </p>
      ) : null}
      {problem ? <p role="alert" data-child-problem className={cn('text-xs', offer ? 'text-attn-text' : 'text-error-foreground')}>{problem}</p> : null}
      {offer ? <div><Button size="sm" variant="primary" data-child-apply disabled={busy} onClick={() => bring(true)}>{WORKTREE_TASK.bring.applyUnsaved}</Button></div> : null}
    </div>
  );
}
