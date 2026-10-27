import { ACCOUNT_KIND_INFO, CLI_READINESS } from '#config';
import { accountKind } from '../accounts/parts';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { GrokSetupNotice } from './GrokSetupNotice';
import { type PreflightFold, useReportProblem } from '../home/preflightFold';

/**
 * ticket 475: New chat page, Grok. Shown only when a Grok account exists; hidden when installed and signed in.
 * Missing / signed out: the same inline notice the composer shows (run `grok` once in a terminal; the app never signs in).
 */
export function GrokPreflight(fold: PreflightFold = {}) {
  const has = useIdx((s) => s.profiles.some((p) => ACCOUNT_KIND_INFO[accountKind(p)].agent === 'grok'));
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
