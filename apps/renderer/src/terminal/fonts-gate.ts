import { TERMINAL } from '@idx/protocol/config'

let gate: Promise<void> | null = null

/** First fit waits for fonts (Yantra Phase 3): metrics from fallback fonts mis-size cells. */
export function fontsReady(
  timeoutMs: number = TERMINAL.fontsGateTimeoutMs,
  doc: { fonts?: { ready: Promise<unknown> } } | undefined = globalThis.document,
): Promise<void> {
  if (gate) return gate
  const ready = doc?.fonts ? doc.fonts.ready.then(() => undefined) : Promise.resolve()
  gate = Promise.race([ready, new Promise<void>((r) => { setTimeout(r, timeoutMs) })])
  return gate
}

export function resetFontsGateForTests(): void { gate = null }
