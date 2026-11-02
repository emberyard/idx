import { GEMINI_CLI, PRODUCT_NAME } from '#config';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { preload } from '../host/preload';
import type { GeminiCheck } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { Button } from '../ui';

export const GEMINI_SIGNED_OUT_TITLE = 'Gemini CLI is not signed in yet — add an API key from Google AI Studio';
/**
 * Sign-in facts, from Google's own pages (checked 2026-10-13): the 19 May 2026 developers.googleblog.com post and the
 * geminicli.com banner say free personal Google sign-in (Code Assist for individuals) stopped on 18 June 2026; the
 * free AI Studio key tier is stated only on geminicli.com's quota page, so it is attributed, not promised.
 */
export const GEMINI_FREE_KEY_NOTE = "AI Studio keys have a free tier: 250 requests a day, Flash models (per Google's quota page).";
export const GEMINI_WORK_SIGN_IN_NOTE = 'Sign in with Google is for work or school accounts with Gemini Code Assist Standard or Enterprise. Personal free sign-in no longer works in Gemini CLI.';
export const GEMINI_FREE_PLANS_NOTE = `Free Google plans now use Antigravity (agy), which ${PRODUCT_NAME} runs in its terminal.`;
export const GEMINI_AGY_NOTE = 'Antigravity (agy) is installed, so Gemini chats can still open in the terminal.';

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
 * Sibling of ClaudeSetupNotice. `missing`: install it, or point Settings at it. `signed-out`: add an API key
 * (Settings ▸ Profiles; AI Studio has a free tier), or a work/school Google sign-in in the built-in terminal.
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
  const signIn = kind === 'signed-out' ? [GEMINI_FREE_KEY_NOTE, GEMINI_WORK_SIGN_IN_NOTE, GEMINI_FREE_PLANS_NOTE] : [];
  const lines = [why ?? detail, agy, ...signIn].filter((x) => x !== undefined && x !== null && x !== '');
  return (
    // ticket 88: a calm card (card surface, hairline border, ink title); amber is only the small glyph. A Gemini setup gap
    // is advice next to a working Claude, not an alarm, and the amber wash read loud on the light theme's ivory.
    <div role="alert" data-testid="gemini-setup-notice" data-kind={kind}
      className={cn('flex flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground', className)}>
      <p className="flex items-start gap-2 font-medium text-foreground">
        <TriangleAlert aria-hidden data-testid="gemini-setup-glyph" className="mt-0.5 size-icon-sm shrink-0 text-warning-foreground" />
        <span>{title}</span>
      </p>
      {lines.map((l, i) => <div key={i} className="text-xs text-muted-foreground">{l}</div>)}
      <div className="flex flex-wrap items-center gap-1.5">
        {kind === 'missing' ? (
          <>
            <Button size="xs" variant="primary" onClick={() => void preload().openExternal(GEMINI_CLI.installDocsUrl)}>Install Gemini CLI</Button>
            <Button size="xs" variant="outline" onClick={() => actions.openSettings('profiles')}>Set path in Settings</Button>
          </>
        ) : (
          <>
            <Button size="xs" variant="primary" onClick={() => actions.openSettings('profiles')}>Add API key</Button>
            {check?.path ? <Button size="xs" variant="outline" onClick={() => void actions.signInToGemini(check.path!)}>Sign in with Google (work or school)</Button> : null}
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
