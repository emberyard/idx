import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import type { NoticePart } from '@idx/protocol/schemas';
import { GitBranch } from 'lucide-react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { Button } from '../ui';
import { CliMark } from '../ui/CliMark';
import { LazyMarkdown as Markdown } from './LazyMarkdown';

const C = ORCHESTRATION.copy;

/**
 * ticket 729: the summary card a finished child leaves in its main chat: the child's own last answer, quoted, the number of files it changed
 * and Open child. It says it came from a child and is information, not an instruction (the main chat's own rules still apply). Quiet: ink,
 * red only for a failure; it never asks for anything.
 */
export function ChildResultRow({ part, sessionId }: { part: NoticePart & { childResult: NonNullable<NoticePart['childResult']> }; sessionId: string }) {
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? '');
  const r = part.childResult;
  const agent = (['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode'] as const).find((k) => k === r.cli);
  return (
    <div data-child-result={r.childId} data-child-outcome={r.outcome} className="transcript-card flex min-w-0 flex-col gap-1 border-border bg-card px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <span data-child-title title={part.title} className={cn('min-w-0 flex-1 truncate text-sm font-medium', r.outcome === 'failed' ? 'text-error-foreground' : 'text-foreground')}>{part.title}</span>
        {agent ? <CliMark agent={agent} always size="sm" surface="panel" /> : null}
        {part.linkSessionId ? <Button size="xs" variant="ghost-muted" data-child-open onClick={() => { void actions.openChat(projectId, part.linkSessionId!); }}>{C.cardOpen}</Button> : null}
      </div>
      {/* ticket 940: the child's answer is an answer: tables, lists and code read as such (it showed as raw markdown with pipes and stars). */}
      {part.detail ? <div data-child-text className="min-w-0 text-sm"><Markdown text={part.detail} /></div> : null}
      <p className="text-xs text-muted-foreground">{C.cardFrom}</p>
    </div>
  );
}
