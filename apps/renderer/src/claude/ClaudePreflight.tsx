import { CircleCheck } from 'lucide-react';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { ClaudeSetupNotice } from './ClaudeSetupNotice';

/**
 * ticket 47: Home's calm pre-flight. Before the first chat: is Claude Code installed (version) and signed in?
 * All good → one quiet line. Missing / signed out → the fix, one click away. Re-checks when a send finds it missing.
 */
export function ClaudePreflight() {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('claude.check', {}), [client, nonce]);
  const c = check.data;
  // Loading, or a host too old to answer: say nothing rather than alarm.
  if (!c) return null;
  if (!c.found) {
    return <ClaudeSetupNotice kind="missing" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left" />;
  }
  if (c.signedIn === false) {
    return (
      <ClaudeSetupNotice kind="signed-out" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left"
        detail={`Claude Code ${c.version ?? ''} found at ${c.path ?? ''}.`} />
    );
  }
  return (
    <p data-testid="claude-preflight" className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      <CircleCheck aria-hidden className="size-icon-sm text-success-foreground" />
      <span>Claude Code {c.version}{c.signedIn ? ' · signed in' : ''}</span>
    </p>
  );
}
