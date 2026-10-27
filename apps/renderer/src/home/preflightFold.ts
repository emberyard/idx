import { useEffect } from 'react';
import type { CliId } from '#config';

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
