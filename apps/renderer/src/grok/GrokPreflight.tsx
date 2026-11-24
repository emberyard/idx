import { CLI_READINESS } from '#config';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { GrokSetupNotice } from './GrokSetupNotice';
import { type PreflightFold, usePreflightWanted, useReportProblem } from '../home/preflightFold';

/**
 * ticket 475: New chat page, Grok. Shown only when a Grok account exists; hidden when installed and signed in.
 * Missing / signed out: the same inline notice the composer shows (run `grok` once in a terminal; the app never signs in).
 */
export function GrokPreflight(fold: PreflightFold = {}) {
  // Ticket 1384: no probe for a grok that is not installed here or that the person hid (unless the composer is on it).
  const has = usePreflightWanted('grok', fold.folded);
  if (!has) return null;
  return <GrokPreflightCheck {...fold} />;
}

function GrokPreflightCheck({ folded = false, onProblem }: PreflightFold) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('grok.check', {}), [client, nonce]);
  const c = check.data;
  useReportProblem('grok', !!c && (!c.found || c.auth === 'none'), onProblem);
  if (folded) return null;
  if (!c) return null;
  const common = { check: c, onRetry: check.retry, retryLabel: CLI_READINESS.checkAgain, className: 'mt-3 w-full text-left' };
  if (!c.found) return <GrokSetupNotice kind="missing" {...common} />;
  if (c.auth === 'none') return <GrokSetupNotice kind="signed-out" {...common} />;
  return null;
}
