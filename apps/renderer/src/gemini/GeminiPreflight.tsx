import { ACCOUNTS, AGY_CHAT, GEMINI_AUTH_LABELS } from '#config';
import { CircleCheck, SquareTerminal } from 'lucide-react';
import type { GeminiCheck } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { Button } from '../ui';
import { useAsync } from '../lib/useAsync';
import { GeminiSetupNotice } from './GeminiSetupNotice';
import { type PreflightFold, useReportProblem } from '../home/preflightFold';
import { WarnIcon } from '../ui/icons';

/** The Gemini profile Home's check is about: the draft's when it is Gemini, else the first Gemini profile (null: none). */
function useGeminiProfileId(): string | null {
  return useIdx((s) => {
    const draft = s.profiles.find((p) => p.id === s.draft.profileId);
    if (draft?.provider === 'gemini') return draft.id;
    // ticket 68: the built-in Gemini account (your setup) first; never a metered one by default.
    return s.profiles.find((p) => p.id === ACCOUNTS.defaultIds.gemini)?.id ?? s.profiles.find((p) => p.provider === 'gemini' && !p.metered)?.id ?? null;
  });
}

/**
 * Gemini parity: Home's calm Gemini pre-flight, under Claude's. Shown only when a Gemini profile exists (a Claude-only setup
 * is never told about a CLI it does not use). Installed + signed in → one quiet line. Signed out → add a free key or
 * sign in with Google. Missing → install / set path (and, when `agy` is there, that the terminal still works).
 */
export function GeminiPreflight(fold: PreflightFold = {}) {
  const profileId = useGeminiProfileId();
  if (!profileId) return null;
  return <GeminiPreflightCheck profileId={profileId} {...fold} />;
}

function GeminiPreflightCheck({ profileId, folded = false, onProblem }: { profileId: string } & PreflightFold) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('gemini.check', { profileId }), [client, profileId, nonce]);
  const c = check.data;
  // ticket 638: the Antigravity line is not a set-up card: it always shows; only the Gemini card folds.
  useReportProblem('gemini', !!c && c.agy?.where !== 'chat' && (!c.found || c.auth === 'none'), onProblem);
  // Loading, or a host too old to answer: say nothing rather than alarm.
  if (!c) return null;
  // ticket 1259 round 2: the box is on another agent: nothing about Gemini or Antigravity under it (it read as a bug under a Claude box).
  if (folded) return null;
  // A business Antigravity sign-in runs Gemini chats in agy: its line is the whole story (ticket 70).
  if (c.agy?.where === 'chat') return <AgyPreflightLine agy={c.agy} />;
  // Terminal-only (a personal account): the start card with its switch says where chats open, so only a sign-in problem is worth a line here.
  const agyLine = c.agy && c.agy.signedIn === false ? <AgyPreflightLine agy={c.agy} /> : null;
  if (!c.found) {
    return <>
      <GeminiSetupNotice kind="missing" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left" />
      {agyLine}
    </>;
  }
  if (c.auth === 'none') {
    return <>
      <GeminiSetupNotice kind="signed-out" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left"
        detail={`Gemini CLI ${c.version ?? ''} found at ${c.path ?? ''}.`} />
      {agyLine}
    </>;
  }
  // ticket 475: fine = nothing shown (a business Antigravity route is handled above: it changes where chats open).
  return null;
}

/**
 * Ticket 70: Antigravity (`agy`) on Home: version, where its chats open, and sign-in. "Sign in" runs `agy` in the
 * built-in terminal (Google's own sign-in screen); the app never starts a sign-in anywhere else.
 */
export function AgyPreflightLine({ agy }: { agy: NonNullable<GeminiCheck['agy']> }) {
  const actions = useActions();
  const label = `Antigravity${agy.version ? ` ${agy.version}` : ''}`;
  const where = agy.where === 'chat' ? AGY_CHAT.copy.businessChat : AGY_CHAT.copy.consumerTerminalOnly;
  const signIn = agy.path ? (
    <Button size="sm" variant="secondary" onClick={() => void actions.signInToGemini(agy.path!)}>
      <SquareTerminal aria-hidden className="size-icon-sm" />Sign in
    </Button>
  ) : null;
  if (agy.signedIn === false) {
    return (
      <div data-testid="agy-preflight" data-state="signed-out" className="mt-2 flex flex-col items-center gap-1.5 text-xs">
        <p className="flex items-center gap-1.5 text-attn-text">
          <WarnIcon aria-hidden className="size-icon-sm shrink-0" />
          <span>{label}: {AGY_CHAT.copy.signedOut}</span>
        </p>
        <p className="text-muted-foreground">{where}</p>
        <div>{signIn}</div>
      </div>
    );
  }
  return (
    <div data-testid="agy-preflight" data-state={agy.signedIn === true ? 'signed-in' : 'unknown'} data-where={agy.where} className="mt-1 flex flex-col items-center gap-1 text-xs text-muted-foreground">
      <p className="flex items-center gap-1.5">
        <CircleCheck aria-hidden className="size-icon-sm text-ok" />
        <span>{label}{agy.signedIn === true ? ' · signed in' : ''}</span>
      </p>
      <p>{where}</p>
    </div>
  );
}
