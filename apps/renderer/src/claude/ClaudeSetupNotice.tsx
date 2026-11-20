import { CLAUDE_CLI } from '#config';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { preload } from '../host/preload';
import type { ClaudeCheck } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { Button } from '../ui';

/** Why a check failed beyond "not found": a skipped Settings / env path, or a binary that is not Claude Code. */
export function checkProblem(c: ClaudeCheck | null | undefined): string | undefined {
  if (!c || c.found) return undefined;
  const parts: string[] = [];
  if (c.ignoredPath && c.ignoredPath !== c.path) parts.push(`${c.ignoredPath} is set as the path but is not an executable, so it was skipped.`);
  if (c.path && c.error) parts.push(c.error);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * ticket 46/47: "Claude Code isn't usable yet" with the one-click fixes, inline (composer, Home), never a toast.
 * `missing`: install it, or point Settings at it. `signed-out`: sign in from the built-in terminal.
 */
export function ClaudeSetupNotice({ kind, check, onRetry, retryLabel = 'Try again', detail, className }: {
  kind: 'missing' | 'signed-out';
  check?: ClaudeCheck | null | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  detail?: ReactNode;
  className?: string | undefined;
}) {
  const actions = useActions();
  const title = kind === 'missing' ? CLAUDE_CLI.notFoundMessage : 'Claude Code is not signed in — sign in to start chatting';
  const why = kind === 'missing' ? checkProblem(check) : undefined;
  const looked = kind === 'missing' && check?.tried?.length ? CLAUDE_CLI.checkedPaths(check.tried) : undefined;
  return (
    <div role="alert" data-testid="claude-setup-notice" data-kind={kind}
      className={cn('flex flex-col gap-2 rounded-lg border border-attn-border bg-attn-surface px-3 py-2.5 text-sm', className)}>
      <p className="flex items-start gap-2 font-medium text-attn-text">
        <TriangleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0" />
        <span>{title}</span>
      </p>
      {why || detail || looked ? <div className="text-xs text-muted-foreground">{why ?? detail}{looked ? <div>{looked}</div> : null}</div> : null}
      <div className="flex flex-wrap gap-1.5">
        {kind === 'missing' ? (
          <>
            <Button size="sm" variant="primary" onClick={() => void preload().openExternal(CLAUDE_CLI.installDocsUrl)}>Install Claude Code</Button>
            <Button size="sm" variant="secondary" onClick={() => actions.openSettings('profiles')}>Set path in Settings</Button>
          </>
        ) : check?.path ? (
          <Button size="sm" variant="primary" onClick={() => void actions.signInToClaude(check.path!)}>Sign in</Button>
        ) : null}
        {onRetry ? <Button size="sm" variant="ghost" onClick={onRetry}>{retryLabel}</Button> : null}
      </div>
    </div>
  );
}
