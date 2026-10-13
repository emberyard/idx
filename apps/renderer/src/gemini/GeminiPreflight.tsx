import { ACCOUNTS, GEMINI_AUTH_LABELS } from '#config';
import { CircleCheck } from 'lucide-react';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { GeminiSetupNotice } from './GeminiSetupNotice';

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
export function GeminiPreflight() {
  const profileId = useGeminiProfileId();
  if (!profileId) return null;
  return <GeminiPreflightCheck profileId={profileId} />;
}

function GeminiPreflightCheck({ profileId }: { profileId: string }) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('gemini.check', { profileId }), [client, profileId, nonce]);
  const c = check.data;
  // Loading, or a host too old to answer: say nothing rather than alarm.
  if (!c) return null;
  if (!c.found) {
    return <GeminiSetupNotice kind="missing" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left" />;
  }
  if (c.auth === 'none') {
    return (
      <GeminiSetupNotice kind="signed-out" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left"
        detail={`Gemini CLI ${c.version ?? ''} found at ${c.path ?? ''}.`} />
    );
  }
  return (
    <p data-testid="gemini-preflight" className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      <CircleCheck aria-hidden className="size-icon-sm text-success-foreground" />
      <span>Gemini CLI {c.version}{` · ${GEMINI_AUTH_LABELS[c.auth]}`}</span>
    </p>
  );
}
