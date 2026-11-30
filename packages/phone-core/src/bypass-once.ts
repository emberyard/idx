import { bypassConfirmedFor, type BypassFacts } from '@idx/protocol/config';

/**
 * IDX-1343: Run without asking is confirmed once per project on a phone, as on the Mac. The Mac's own record (`bypassConfirmed`,
 * Full access, Always use Bypass) counts; so does a confirm made on this phone while the app runs (the Mac records that one too, on
 * the first call that carries `confirmBypass`, so it survives a restart through `safety.get`). A chat with no project has nothing
 * for the Mac to record, so its confirm is remembered here only.
 */
const confirmedHere = new Set<string>();
const keyOf = (projectId: string | null | undefined): string => projectId ?? '';

/** True when the phone must show the one-tap confirm before Run without asking in this project. */
export function bypassAskNeeded(facts: BypassFacts, projectId: string | null | undefined): boolean {
  return !bypassConfirmedFor(facts, projectId ?? null) && !confirmedHere.has(keyOf(projectId));
}

/** The person confirmed Run without asking for this project on this phone. */
export function rememberBypass(projectId: string | null | undefined): void {
  confirmedHere.add(keyOf(projectId));
}

/** Tests only. */
export function forgetBypassConfirms(): void {
  confirmedHere.clear();
}

/**
 * The flag every Bypass call from a phone carries. A released Mac checks it on every call (`guard.ts` bypassGate) and records the
 * project on the first one, so the phone always sends it once the person confirmed (here or on the Mac). Other modes send nothing.
 */
export function bypassFlag(mode: string | null | undefined): { confirmBypass?: true } {
  return mode === 'bypass' ? { confirmBypass: true } : {};
}
