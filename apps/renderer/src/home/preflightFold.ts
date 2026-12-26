import { useEffect } from 'react';
import { ACCOUNT_KIND_INFO, type CliId } from '#config';
import { accountKind } from '../accounts/parts';
import { useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 638 (panels audit F16): a New chat page pre-flight can be folded. Folded, it still checks, says whether its CLI needs setting up
 * (`onProblem`), and draws nothing: the page lists it on one line instead of a full card.
 */
export interface PreflightFold { folded?: boolean | undefined; onProblem?: ((cli: CliId, problem: boolean) => void) | undefined }

/** Reports `problem` for `cli` while mounted, and "no problem" when it goes away. */
export function useReportProblem(cli: CliId, problem: boolean, onProblem: PreflightFold['onProblem']): void {
  useEffect(() => {
    onProblem?.(cli, problem);
  }, [cli, problem, onProblem]);
  useEffect(() => () => onProblem?.(cli, false), [cli, onProblem]);
}

/**
 * Ticket 1384: whether a folded New chat page pre-flight should look at its CLI at all. Not when no account of it can run here (the host
 * already found it missing: looking again only spawns a probe) and not when the person left it out of the model picker. The pre-flight
 * of the CLI the composer is on (not folded) always looks.
 */
export function usePreflightWanted(agent: 'grok' | 'cursor', folded: boolean | undefined): boolean {
  const usable = useIdx((s) => s.profiles.some((p) => ACCOUNT_KIND_INFO[accountKind(p)].agent === agent && p.available !== false));
  const any = useIdx((s) => s.profiles.some((p) => ACCOUNT_KIND_INFO[accountKind(p)].agent === agent));
  const hidden = usePrefs((p) => p.pickerHidden.includes(agent));
  if (!any) return false;
  if (!folded) return true;
  return usable && !hidden;
}

/**
 * Ticket 1850: whether the agent has an account other than "your setup" that can run here (present on this Mac, not switched off). The pre-flight
 * checks only the default sign-in, so a signed-out default must not make the whole agent read "Not set up" while another account works.
 */
export function useOtherAccountUsable(agent: CliId): boolean {
  return useIdx((s) => s.profiles.some((p) => {
    const kind = accountKind(p);
    return ACCOUNT_KIND_INFO[kind].agent === agent && kind !== `${agent}-default` && p.available !== false && p.off !== true;
  }));
}
