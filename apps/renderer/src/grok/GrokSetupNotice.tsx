import { CLI_READINESS, GROK_CLI } from '#config';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { GrokCheck } from '../host/rpc';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { useActions } from '../store/context';
import { Button } from '../ui';

// ticket 475: the same wording pattern as every other CLI (CLI_READINESS.line).
export const GROK_SIGNED_OUT_TITLE = CLI_READINESS.line.signedOut(CLI_READINESS.names.grok);
export const GROK_SIGNED_OUT_LINES: readonly string[] = [
  'Open a terminal, run `grok` once and sign in there. Nothing here signs in for you.',
  'On a machine with no browser, set XAI_API_KEY in the environment instead.',
];

/** Why a Grok check failed beyond "not found": a skipped Settings path, or a binary that is not Grok. */
export function grokCheckProblem(c: GrokCheck | null | undefined): string | undefined {
  if (!c || c.found) return undefined;
  return c.path && c.error ? c.error : undefined;
}

/**
 * ticket 458: "Grok isn't usable yet", inline (composer, Settings), never a toast. `missing`: the install command to run yourself
 * (the installer is never run for you) or a path in Settings. `signed-out`: run `grok` once in a terminal.
 */
export function GrokSetupNotice({ kind, check, onRetry, retryLabel = 'Try again', detail, className }: {
  kind: 'missing' | 'signed-out';
  check?: GrokCheck | null | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  detail?: ReactNode;
  className?: string | undefined;
}) {
  const actions = useActions();
  const title = kind === 'missing' ? CLI_READINESS.line.missing(CLI_READINESS.names.grok) : GROK_SIGNED_OUT_TITLE;
  const lines = [grokCheckProblem(check) ?? detail, ...(kind === 'signed-out' ? GROK_SIGNED_OUT_LINES : []), GROK_CLI.privacyNote].filter((x) => x !== undefined && x !== null && x !== '');
  return (
    <div role="alert" data-testid="grok-setup-notice" data-kind={kind}
      className={cn('flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground', className)}>
      <p className="flex items-start gap-2 font-medium text-foreground">
        <TriangleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-warning-foreground" />
        <span>{title}</span>
      </p>
      {kind === 'missing' ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>Run this in a terminal, then try again:</span>
          <code data-testid="grok-install-command" className="select-all rounded-md bg-muted px-2 py-1 font-mono text-foreground">{GROK_CLI.installCommand}</code>
        </div>
      ) : null}
      {lines.map((l, i) => <div key={i} className="text-xs text-muted-foreground">{l}</div>)}
      <div className="flex flex-wrap items-center gap-1.5">
        {kind === 'missing' ? (
          <>
            <Button size="xs" variant="primary" onClick={() => void copyText(GROK_CLI.installCommand, 'Install command')}>Copy install command</Button>
            <Button size="xs" variant="outline" onClick={() => actions.openSettings('profiles')}>Set path in Settings</Button>
          </>
        ) : null}
        {onRetry ? <Button size="xs" variant={kind === 'signed-out' ? 'primary' : 'ghost'} onClick={onRetry}>{retryLabel}</Button> : null}
      </div>
    </div>
  );
}
