import type { PermissionDecision } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

/** Allow or Deny that did not reach the Mac. Kept until the Mac accepts it, including after a reload. */
const UNSENT_KEY = PHONE_WEB.unsentKey;
const unsent = new Map<string, PermissionDecision>();
/** Requests the Mac says already have an answer (this visit only). */
const elsewhere = new Set<string>();
let onChange: () => void = () => {};

export function setUnsentListener(fn: () => void): void { onChange = fn; }

function readUnsent(): void {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(UNSENT_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return;
    for (const [id, decision] of Object.entries(raw)) {
      if (decision === 'allow' || decision === 'deny' || decision === 'always') unsent.set(id, decision);
    }
  } catch { /* private mode: this visit still remembers */ }
}
function writeUnsent(): void {
  try {
    if (unsent.size === 0) globalThis.localStorage?.removeItem(UNSENT_KEY);
    else globalThis.localStorage?.setItem(UNSENT_KEY, JSON.stringify(Object.fromEntries(unsent)));
  } catch { /* private mode */ }
}
readUnsent();

export function markAnswerUnsent(requestId: string, decision: PermissionDecision = 'allow'): void {
  unsent.set(requestId, decision);
  writeUnsent();
  onChange();
}
export function clearAnswerUnsent(requestId: string): void {
  if (!unsent.delete(requestId)) return;
  writeUnsent();
  onChange();
}
export function answerUnsent(requestId: string): PermissionDecision | undefined {
  return unsent.get(requestId);
}
export function markAnsweredElsewhere(requestId: string): void {
  elsewhere.add(requestId);
  onChange();
}
export function answeredElsewhere(requestId: string): boolean {
  return elsewhere.has(requestId);
}
export function answerWord(decision: PermissionDecision): string {
  if (decision === 'deny') return PHONE_WORDS.buttons.deny;
  return PHONE_WORDS.buttons.allow;
}

/** A request that is resolved (here, on the Mac or anywhere else) no longer needs its kept answer or its note. */
export function forgetRequest(requestId: string): void {
  const had = unsent.delete(requestId);
  const had2 = elsewhere.delete(requestId);
  if (had) writeUnsent();
  if (had || had2) onChange();
}

/** Tests: forget everything kept. */
export function resetUnsent(): void {
  unsent.clear();
  elsewhere.clear();
  writeUnsent();
  onChange();
}
