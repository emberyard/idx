import { CLAUDE_CLI } from '#config';
import { useClient } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { useIdx } from '../store/context';
import { ClaudeSetupNotice } from './ClaudeSetupNotice';
import { type PreflightFold, useReportProblem } from '../home/preflightFold';

/**
 * Home's calm pre-flight. Before the first chat: is Claude Code installed (version) and signed in?
 * All good → one quiet line. Missing / signed out → the fix, one click away. Re-checks when a send finds it missing.
 * A failed check is always shown, even when chats already exist: the host's check is the one source of truth.
 */
export function ClaudePreflight({ folded = false, onProblem }: PreflightFold = {}) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('claude.check', {}), [client, nonce]);
  const c = check.data;
  useReportProblem('claude', !!c && (!c.found || c.signedIn === false), onProblem);
  if (folded) return null;
  // Loading, or a host too old to answer: say nothing rather than alarm.
  if (!c) return null;
  if (!c.found) {
    return <ClaudeSetupNotice kind="missing" check={c} onRetry={check.retry} retryLabel={CLAUDE_CLI.checkAgain} className="mt-3 w-full text-left" />;
  }
  if (c.signedIn === false) {
    return (
      <ClaudeSetupNotice kind="signed-out" check={c} onRetry={check.retry} retryLabel={CLAUDE_CLI.checkAgain} className="mt-3 w-full text-left"
        detail={CLAUDE_CLI.signedOutDetail(c.version, c.path)} />
    );
  }
  // Installed and signed in is not news: nothing is shown when every CLI is fine.
  return null;
}
