import type { Connection, Negotiated } from '@idx/phone-core';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { MethodName } from '@idx/protocol/schemas';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import type { StepUpDecision } from '@idx/link';

/** Host-link method (origin/feat/IDX-1185-host-link `LINK_HOST.stepUpMethod`). */
export const LINK_STEP_UP = 'link.stepUp';
/** Phone confirms a borrowed browser. The host link has no separate name for this yet. */
export const LINK_APPROVE_GUEST = 'link.approveGuest';
export const LINK_FEATURE = 'link.relay' as const;

export const UPDATE_MAC = PHONE_COMPAT.copy.macPairing.title;

export interface StepUpIssued {
  message: string;
  actionText: string;
  decision: StepUpDecision;
  expiresAt: number;
}

export function macKnowsLink(compat: Negotiated | null): boolean {
  return compat !== null && compat.features.has(LINK_FEATURE);
}

/** Older Mac: NotSupported before send, or MethodNotFound if the call still went. */
export function macNeedsUpdate(err: unknown): boolean {
  if (!(err instanceof RpcError)) return false;
  return err.code === RpcErrorCode.NotSupported || err.code === RpcErrorCode.MethodNotFound;
}

export async function fetchStepUp(conn: Connection, params: { sessionId: string; permissionId: string; decision: StepUpDecision }): Promise<StepUpIssued | 'update'> {
  try {
    const result = await conn.call(LINK_STEP_UP as MethodName, params as never);
    const row = result as Partial<StepUpIssued>;
    if (typeof row.message !== 'string' || typeof row.actionText !== 'string' || typeof row.expiresAt !== 'number') return 'update';
    if (row.decision !== 'allow' && row.decision !== 'always' && row.decision !== 'bypass') return 'update';
    return { message: row.message, actionText: row.actionText, decision: row.decision, expiresAt: row.expiresAt };
  } catch (err) {
    if (macNeedsUpdate(err)) return 'update';
    throw err;
  }
}

export async function sendGuestApproval(conn: Connection, body: { guestPub: string; name: string; signature: string }): Promise<'sent' | 'update'> {
  try {
    await conn.call(LINK_APPROVE_GUEST as MethodName, body as never);
    return 'sent';
  } catch (err) {
    if (macNeedsUpdate(err)) return 'update';
    throw err;
  }
}
