import { CLI_READINESS, CURSOR_CLI } from '#config';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { useActions } from '../store/context';
import { Button } from '../ui';

const R = CLI_READINESS;

/**
 * ticket 475: "Cursor isn't usable yet", inline (composer, New chat page), never only a toast. Sibling of GrokSetupNotice.
 * `missing`: the install command as text with Copy (never run). `signed-out`: run the login in a terminal (never started here).
 * `old-build`: the detected build and the update command as text with Copy (never run).
 */
export function CursorSetupNotice({ kind, version, onRetry, retryLabel = 'Try again', detail, className }: {
  kind: 'missing' | 'signed-out' | 'old-build';
  version?: string | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  detail?: ReactNode;
  className?: string | undefined;
}) {
  const actions = useActions();
  const title = kind === 'missing' ? R.line.missing(R.names.cursor) : kind === 'signed-out' ? R.line.signedOut(R.names.cursor) : R.line.oldBuild(R.names.cursor, version ?? '');
  const command = kind === 'missing' ? CURSOR_CLI.installCommand : kind === 'old-build' ? CURSOR_CLI.updateCommand : null;
  return (
    <div role="alert" data-testid="cursor-setup-notice" data-kind={kind}
      className={cn('flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground', className)}>
      <p className="flex items-start gap-2 font-medium text-foreground">
        <TriangleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-warning-foreground" />
        <span>{title}</span>
      </p>
      {command ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{kind === 'missing' ? R.installStep : R.oldBuildStep}</span>
          <code data-testid="cursor-command" className="select-all rounded-md bg-muted px-2 py-1 font-mono text-foreground">{command}</code>
        </div>
      ) : null}
      {kind === 'signed-out' ? <div className="text-xs text-muted-foreground">{R.signInSteps.cursor}</div> : null}
      {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
      <div className="text-xs text-muted-foreground">{R.neverAuto}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        {command ? <Button size="xs" variant="primary" onClick={() => void copyText(command, kind === 'missing' ? 'Install command' : 'Update command')}>{kind === 'missing' ? R.copyInstall : R.copyUpdate}</Button> : null}
        {kind === 'missing' ? <Button size="xs" variant="outline" onClick={() => actions.openSettings('profiles')}>Set path in Settings</Button> : null}
        {onRetry ? <Button size="xs" variant={kind === 'signed-out' ? 'primary' : 'ghost'} onClick={onRetry}>{retryLabel}</Button> : null}
      </div>
    </div>
  );
}
