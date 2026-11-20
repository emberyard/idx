import { showMissingCliBanner } from '@idx/protocol/chat-facts';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { ClaudeSetupNotice } from './ClaudeSetupNotice';
import { type PreflightFold, useReportProblem } from '../home/preflightFold';

/**
 * ticket 47: Home's calm pre-flight. Before the first chat: is Claude Code installed (version) and signed in?
 * All good → one quiet line. Missing / signed out → the fix, one click away. Re-checks when a send finds it missing.
 */
export function ClaudePreflight({ folded = false, onProblem }: PreflightFold = {}) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('claude.check', {}), [client, nonce]);
  const c = check.data;
  const liveClaude = useIdx((s) => Object.values(s.sessions).filter((x) => x.kind === 'claude' && !x.archived).length);
  useReportProblem('claude', !!c && (showMissingCliBanner(!c.found, liveClaude) || (c.found && c.signedIn === false)), onProblem);
  if (folded) return null;
  // Loading, or a host too old to answer: say nothing rather than alarm.
  if (!c) return null;
  if (showMissingCliBanner(!c.found, liveClaude)) {
    return <ClaudeSetupNotice kind="missing" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left" />;
  }
  if (c.signedIn === false) {
    return (
      <ClaudeSetupNotice kind="signed-out" check={c} onRetry={check.retry} retryLabel="Check again" className="mt-3 w-full text-left"
        detail={`Claude Code ${c.version ?? ''} found at ${c.path ?? ''}.`} />
    );
  }
  // ticket 475: installed and signed in is not news: nothing is shown when every CLI is fine.
  return null;
}
