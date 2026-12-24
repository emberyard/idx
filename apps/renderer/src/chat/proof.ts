import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import type { ChatResultDetail } from '@idx/protocol/schemas';

const C = CALM_SCREEN.copy;

/** ticket 1918: what the button under a failed or outdated check writes in the message box; null = no button. It sends nothing. */
export function fixRequestFor(d: ChatResultDetail): { button: string; text: string } | null {
  const failed = d.checks.filter((c) => !c.ok).map((c) => c.label);
  if (failed.length > 0) return { button: C.fixFailed, text: C.fixFailedText(failed.join(', ')) };
  const stale = (d.unproven ?? []).filter((c) => c.state === 'stale').map((c) => c.label);
  return stale.length > 0 ? { button: C.fixStale, text: C.fixStaleText(stale.join(', ')) } : null;
}
