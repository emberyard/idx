import { PHONE_REMOTE, type PhoneMode } from '@idx/protocol/config';
import { GUEST_TTL_MS, PASSKEY_FRESH_MS, COPY } from './constants.ts';

export type LinkKind = 'browser' | 'guest';
export type RiskName = 'low' | 'medium' | 'high' | 'held';

export interface ClientPowers {
  /** Direct Wi-Fi or Tailscale keeps today's buttons. */
  channel: 'direct' | 'relay';
  kind: LinkKind | null;
  expiresAt?: number;
  passkeyId?: string;
  passkeyAt?: number;
}

export const DIRECT: ClientPowers = { channel: 'direct', kind: null };

let current: ClientPowers = DIRECT;
const risks = new Map<string, RiskName>();
const listeners = new Set<() => void>();

export function powers(): ClientPowers {
  return current;
}

export function setPowers(next: ClientPowers): void {
  current = next;
  for (const l of listeners) l();
}

export function resetPowers(): void {
  current = DIRECT;
  risks.clear();
  for (const l of listeners) l();
}

export function subscribePowers(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function noteRisk(permissionId: string, risk: RiskName): void {
  risks.set(permissionId, risk);
}

export function riskOf(permissionId: string): RiskName | null {
  return risks.get(permissionId) ?? null;
}

/**
 * The page's own 12-hour mark, for the look-only notice only.
 * Guest expiry is enforced on the host (pull request 963), on the Mac clock, not by this value.
 */
export function guestExpiry(pairedAt: number): number {
  return pairedAt + GUEST_TTL_MS;
}

export function guestFresh(expiresAt: number, now: number): boolean {
  return now < expiresAt;
}

/** High-risk Allow, Always allow, and Bypass are absent on a browser that came through the relay. */
export function offersHighRisk(p: ClientPowers = current): boolean {
  return p.channel !== 'relay';
}

/** Bypass is a high-risk change. A relay browser does not show it. */
export function modesOffered(): readonly PhoneMode[] {
  if (offersHighRisk()) return PHONE_REMOTE.modes;
  return PHONE_REMOTE.modes.filter((m) => m !== 'bypass');
}

/**
 * Whether the page shows a composer or an Allow.
 * A guest's reduced powers and expiry are enforced on the host (pull request 963), not here.
 */
export function offersWrites(p: ClientPowers = current, now = Date.now()): boolean {
  if (p.channel !== 'relay') return true;
  if (p.kind === 'guest') return false;
  if (p.expiresAt !== undefined && !guestFresh(p.expiresAt, now)) return false;
  return true;
}

export function passkeyFresh(p: ClientPowers, now: number): boolean {
  return p.passkeyAt !== undefined && now - p.passkeyAt <= PASSKEY_FRESH_MS && now >= p.passkeyAt;
}

/** A successful passkey assertion. The id stays in memory with the rest of the relay powers. */
export function notePasskey(id: string, at: number): void {
  current = { ...current, passkeyId: id, passkeyAt: at };
  for (const l of listeners) l();
}

export interface Outgoing {
  method: string;
  params: Record<string, unknown>;
}

/**
 * Returns the params to encrypt, or a refusal. A refusal means nothing is written to the socket.
 * High-risk Allow, Always allow, and Bypass are not sent from a relay browser.
 * A low or medium Allow is not sent without a fresh passkey. The sheet that would set one
 * stays behind `phone.browser-passkey`, which is off: pull request 963 never records a passkey.
 * Guest expiry and reduced powers are enforced on the host (pull request 963), not by this client.
 * The screen shows the host's refusal text. Unknown risk is treated as high and refused.
 */
export function reviewOutgoing(p: ClientPowers, method: string, params: Record<string, unknown>, now: number): { ok: true; params: Record<string, unknown> } | { ok: false; message: string } {
  if (p.channel !== 'relay') return { ok: true, params };
  if (method === 'session.setMode' || method === 'session.create') {
    if (params.permissionMode === 'bypass' || params.mode === 'bypass') return { ok: false, message: COPY.browserStepUp };
  }
  if (method === 'session.answerPermission') {
    const decision = params.decision;
    if (decision === 'always') return { ok: false, message: COPY.browserStepUp };
    if (decision === 'allow') {
      const id = typeof params.permissionId === 'string' ? params.permissionId : '';
      const risk = riskOf(id);
      if (risk === null || risk === 'high' || risk === 'held') return { ok: false, message: COPY.browserStepUp };
      if (!passkeyFresh(p, now)) return { ok: false, message: COPY.passkeyStale };
    }
  }
  const { confirmBypass: _c, stepUp: _s, bypassStepUp: _b, ...rest } = params;
  return { ok: true, params: rest };
}
