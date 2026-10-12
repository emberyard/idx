import { GEMINI_CLI } from '#config';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { preload } from '../host/preload';
import type { GeminiCheck } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { Button } from '../ui';

export const GEMINI_SIGNED_OUT_TITLE = 'Gemini CLI is not signed in yet — add a free API key or sign in with Google';
export const GEMINI_AGY_NOTE = 'Antigravity (agy) is installed, so Gemini sessions can still open in the terminal.';

/** Why a Gemini check failed beyond "not found": a skipped Settings / env path, or a binary that is not the Gemini CLI. */
export function geminiCheckProblem(c: GeminiCheck | null | undefined): string | undefined {
  if (!c || c.found) return undefined;
  const parts: string[] = [];
  if (c.ignoredPath && c.ignoredPath !== c.path) parts.push(`${c.ignoredPath} is set as the path but is not an executable, so it was skipped.`);
  if (c.path && c.error) parts.push(c.error);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * Gemini parity: "the Gemini CLI isn't usable yet" with its one-click fixes, inline (Home, composer), never a toast.
 * Sibling of ClaudeSetupNotice. `missing`: install it, or point Settings at it. `signed-out`: add a free API key
 * (Settings ▸ Profiles), get one from Google AI Studio, or sign in with Google in the built-in terminal.
 */
export function GeminiSetupNotice({ kind, check, onRetry, retryLabel = 'Try again', detail, className }: {
  kind: 'missing' | 'signed-out';
  check?: GeminiCheck | null | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  detail?: ReactNode;
  className?: string | undefined;
}) {
  const actions = useActions();
  const title = kind === 'missing' ? GEMINI_CLI.notFoundMessage : GEMINI_SIGNED_OUT_TITLE;
  const why = kind === 'missing' ? geminiCheckProblem(check) : undefined;
  const agy = kind === 'missing' && check?.agyFound === true ? GEMINI_AGY_NOTE : undefined;
  const lines = [why ?? detail, agy].filter((x) => x !== undefined && x !== null && x !== '');
  return (
    <div role="alert" data-testid="gemini-setup-notice" data-kind={kind}
      className={cn('flex flex-col gap-2 rounded-xl border border-warning-border bg-warning-surface px-3 py-2.5 text-sm', className)}>
      <p className="flex items-start gap-2 font-medium text-warning-foreground">
        <TriangleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0" />
        <span>{title}</span>
      </p>
      {lines.map((l, i) => <div key={i} className="text-xs text-muted-foreground">{l}</div>)}
      <div className="flex flex-wrap items-center gap-1.5">
        {kind === 'missing' ? (
          <>
            <Button size="xs" variant="primary" onClick={() => void preload().openExternal(GEMINI_CLI.installDocsUrl)}>Install Gemini CLI</Button>
            <Button size="xs" variant="outline" onClick={() => actions.openSettings('general')}>Set path in Settings</Button>
          </>
        ) : (
          <>
            <Button size="xs" variant="primary" onClick={() => actions.openSettings('profiles')}>Add API key</Button>
            {check?.path ? <Button size="xs" variant="outline" onClick={() => void actions.signInToGemini(check.path!)}>Sign in with Google</Button> : null}
          </>
        )}
        {onRetry ? <Button size="xs" variant="ghost" onClick={onRetry}>{retryLabel}</Button> : null}
        {kind === 'signed-out' ? (
          <button type="button" className="px-1 text-xs text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground"
            onClick={() => void preload().openExternal(GEMINI_CLI.apiKeyUrl)}>Get a free key</button>
        ) : null}
      </div>
    </div>
  );
}
