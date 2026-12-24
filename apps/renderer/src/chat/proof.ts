import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import type { ChatResultDetail } from '@idx/protocol/schemas';

const C = CALM_SCREEN.copy;

/** ticket 1918: the one line over a finished answer: the worst thing its checks showed. */
export function proofWord(d: ChatResultDetail, changed: boolean): { state: string; text: string; tone: string } | null {
  const unproven = d.unproven ?? [];
  const failed = d.checks.find((c) => !c.ok);
  if (failed) return { state: 'failed', text: C.checkFailed(failed.label), tone: 'text-danger-text' };
  if (unproven.some((c) => c.state === 'stale')) return { state: 'stale', text: C.editedAfter, tone: 'text-foreground' };
  if (unproven.some((c) => c.state === 'unfinished')) return { state: 'unfinished', text: C.checksUnfinished, tone: 'text-foreground' };
  if (unproven.length > 0) return { state: 'unknown', text: C.checksUnknown, tone: 'text-muted-foreground' };
  if (d.checks.length > 0) return { state: 'passed', text: C.checksPassed, tone: 'text-success-foreground' };
  return changed ? { state: 'none', text: C.noCheck, tone: 'text-muted-foreground' } : null;
}

/** ticket 1918: what the main button writes in the message box after a failed or outdated check; null = no button. It sends nothing. */
export function fixRequestFor(d: ChatResultDetail | undefined): { button: string; text: string } | null {
  if (!d) return null;
  const failed = d.checks.filter((c) => !c.ok).map((c) => c.label);
  if (failed.length > 0) return { button: C.fixFailed, text: C.fixFailedText(failed.join(', ')) };
  const stale = (d.unproven ?? []).filter((c) => c.state === 'stale').map((c) => c.label);
  return stale.length > 0 ? { button: C.fixStale, text: C.fixStaleText(stale.join(', ')) } : null;
}
