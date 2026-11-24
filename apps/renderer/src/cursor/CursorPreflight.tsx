import { CLI_READINESS, cursorBuildIsOld } from '#config';
import { useClient, useIdx } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { CursorSetupNotice } from './CursorSetupNotice';
import { type PreflightFold, usePreflightWanted, useReportProblem } from '../home/preflightFold';

/**
 * ticket 475: New chat page, Cursor. Shown only when a Cursor account exists; hidden when installed, signed in and current.
 * Missing / signed out / old build: the same inline notice the composer shows.
 */
export function CursorPreflight(fold: PreflightFold = {}) {
  // Ticket 1384: no probe for a cursor that is not installed here or that the person hid (unless the composer is on it).
  const has = usePreflightWanted('cursor', fold.folded);
  if (!has) return null;
  return <CursorPreflightCheck {...fold} />;
}

function CursorPreflightCheck({ folded = false, onProblem }: PreflightFold) {
  const client = useClient();
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const check = useAsync(() => client.call('cursor.check', {}), [client, nonce]);
  const c = check.data;
  useReportProblem('cursor', !!c && (!c.found || c.signedIn === false || cursorBuildIsOld(c.version)), onProblem);
  if (folded) return null;
  if (!c) return null;
  const common = { onRetry: check.retry, retryLabel: CLI_READINESS.checkAgain, className: 'mt-3 w-full text-left' };
  if (!c.found) return <CursorSetupNotice kind="missing" {...common} detail={c.ignoredPath && c.error ? c.error : undefined} />;
  if (c.signedIn === false) return <CursorSetupNotice kind="signed-out" {...common} />;
  if (cursorBuildIsOld(c.version)) return <CursorSetupNotice kind="old-build" version={c.version} {...common} />;
  return null;
}
