import { PHONE_REMOTE, bypassConfirmedFor, type BypassFacts } from '@idx/protocol/config';
import { LINK_HOST } from '@idx/protocol';

/** `stepUp` is true only when the guard itself verified a Face ID step-up for this call (the audit line may then say so). */
export type GuardResult = { ok: true; params: unknown; stepUp?: true } | { ok: false; message: string };

const ALLOWED = new Set<string>(PHONE_REMOTE.methods);
const DEVICE_SCOPED = new Set<string>(PHONE_REMOTE.deviceScoped);
const KINDS = new Set<string>(PHONE_REMOTE.kinds);
const MODES = new Set<string>(PHONE_REMOTE.modes);

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const refuse = (message: string): GuardResult => ({ ok: false, message });

export const GUARD_COPY = {
  method: 'This is not available from a phone.',
  kind: 'This kind of chat cannot be started from a phone.',
  mode: 'From a phone a chat can ask, accept edits, plan or run in Bypass.',
  bypassConfirm: 'Bypass needs your confirmation on the phone first.',
  /** IDX-1185: `PHONE_REMOTE.bypassFromPhone === 'mac-only'`. The Face ID lane replaces that constant. */
  bypassOnMac: PHONE_REMOTE.copy.bypassOnMac,
  deferStart: 'Terminal chats cannot be started from a phone.',
  metered: 'This account is billed per token. Start it on the Mac the first time.',
  images: 'Pictures cannot be sent from a phone yet.',
  folder: 'Pick a folder from the list.',
  account: 'This account cannot start this kind of chat from a phone.',
  guestWrite: LINK_HOST.copy.guestWrite,
  browserStepUp: LINK_HOST.copy.browserStepUp,
  stepUpRequired: LINK_HOST.copy.stepUpRequired,
  stepUpFailed: LINK_HOST.copy.stepUpFailed,
  stepUpLocked: LINK_HOST.copy.stepUpLocked,
  passkeyStale: LINK_HOST.copy.passkeyStale,
  browserPasskeyUnrecorded: LINK_HOST.copy.browserPasskeyUnrecorded,
  guestExpired: LINK_HOST.copy.guestExpired,
} as const;

/** What the guard needs to know about an account (null = no such account). */
export interface GuardAccount { provider: string; kind?: string | undefined; metered?: boolean | undefined }
export interface GuardContext {
  folders: () => Promise<readonly string[]>;
  /** The account a new chat would run on (`undefined` id = the default account). */
  account?: ((id: string | undefined) => GuardAccount | null) | undefined;
  /** IDX-624 S2: the paired phone making the call (from its cookie or the Noise session, never from params) and its checked page Origin. */
  /**
   * IDX-679: Bypass from a phone. `facts` are the Mac's safety prefs (read at call time), `confirm` records the project's confirmation,
   * `projectOf` finds a chat's project. Without them every Bypass needs the phone's own confirmation each time and nothing is recorded.
   */
  bypass?: { facts: () => BypassFacts; confirm: (projectId: string) => void; projectOf: (sessionId: string) => string | null } | undefined;
  caller?: PhoneCaller | undefined;
  /**
   * IDX-1185: relay step-up. `risk` and the signed text are the Mac's own record of the request.
   * `verify` checks the signature against the challenge this Mac issued. It does not take message bytes from the caller.
   */
  stepUp?: {
    now: () => number;
    /** The host's risk for a request that is waiting now (null = not waiting). */
    risk: (sessionId: string, permissionId: string) => 'low' | 'medium' | 'high' | 'held' | null;
    /**
     * The exact text a step-up signs, read from the host's own record at verify time: the waiting command for `allow` and
     * `always`, the Bypass line of that chat for `bypass` (where `permissionId` is the chat id). Null = nothing to approve.
     */
    actionText: (sessionId: string, permissionId: string, decision: 'allow' | 'always' | 'bypass') => string | null;
    verify: (input: { deviceId: string; permissionId: string; decision: 'allow' | 'always' | 'bypass'; signatureB64: string; actionText: string }) => 'ok' | 'bad' | 'locked';
  } | undefined;
}

/** Who is calling. Wi-Fi and Tailscale leave `channel` unset, and the guard then behaves as it did before the relay. */
export interface PhoneCaller {
  deviceId: string;
  origin: string | undefined;
  channel?: 'relay' | 'tailscale' | 'lan' | undefined;
  kind?: 'native' | 'browser' | 'guest' | undefined;
  assurance?: 'none' | 'face-id' | 'passkey' | undefined;
  /** When a browser passkey last succeeded, ms. The transport sets this. The request cannot. */
  passkeyAt?: number | undefined;
  answersLocked?: boolean | undefined;
  /** Guest absolute expiry, ms. */
  expiresAt?: number | undefined;
}

/**
 * IDX-679: Bypass is allowed from a phone under the desktop's rule: it asks once per project (not at all where the project is
 * already confirmed or Always use Bypass is on). The phone's confirm step sends `confirmBypass: true`; the host records it as the
 * desktop does and strips the flag before forwarding.
 */
const GUEST_OK = new Set<string>(LINK_HOST.guestMethods);

function stripCallerFields(p: Record<string, unknown>): Record<string, unknown> {
  const { confirmBypass: _c, phoneName: _n, phonePath: _p, phoneAssurance: _a, stepUp: _s, bypassStepUp: _b, ...rest } = p;
  return rest;
}

/** Relay only. Wi-Fi and Tailscale never enter here. */
function relayPermission(method: string, p: Record<string, unknown>, ctx: GuardContext): GuardResult | null {
  const caller = ctx.caller;
  if (!caller || caller.channel !== 'relay') return null;
  if (caller.expiresAt !== undefined && (ctx.stepUp === undefined || ctx.stepUp.now() >= caller.expiresAt)) return refuse(GUARD_COPY.guestExpired);
  if (caller.kind === 'guest' && !GUEST_OK.has(method)) return refuse(GUARD_COPY.guestWrite);
  if (caller.answersLocked && (method === 'session.answerPermission' || method === 'session.setMode' || method === 'session.create')) {
    return refuse(GUARD_COPY.stepUpLocked);
  }
  return null;
}

type StepDecision = 'allow' | 'always' | 'bypass';

/**
 * A high-risk Allow, Always allow, or any Bypass change on the relay. The signature is checked against the Mac's
 * challenge for this device, request and decision. Browser-kind devices are refused. A guest never reaches this.
 */
function requireRelayStepUp(decision: StepDecision, sessionId: string, permissionId: string, p: Record<string, unknown>, ctx: GuardContext): GuardResult | { ok: true } {
  const caller = ctx.caller!;
  if (caller.kind !== 'native') return refuse(GUARD_COPY.browserStepUp);
  if (!ctx.stepUp) return refuse(GUARD_COPY.stepUpRequired);
  // An answer and a switch into Bypass are two different signatures over two different texts.
  const sig = decision === 'bypass' ? p.bypassStepUp : p.stepUp;
  if (typeof sig !== 'string' || sig.length === 0) return refuse(GUARD_COPY.stepUpRequired);
  // The host's own record of what will run, read now. A command that changed since the challenge no longer matches.
  const actionText = sessionId && permissionId ? ctx.stepUp.actionText(sessionId, permissionId, decision) : null;
  if (actionText === null) return refuse(GUARD_COPY.stepUpRequired);
  const verdict = ctx.stepUp.verify({ deviceId: caller.deviceId, permissionId, decision, signatureB64: sig, actionText });
  if (verdict === 'locked') return refuse(GUARD_COPY.stepUpLocked);
  if (verdict !== 'ok') return refuse(GUARD_COPY.stepUpFailed);
  return { ok: true };
}

/** Null: not a relay caller. `{ ok: true, stepUp }`: allowed so far, and whether a step-up was verified. */
function relayAnswer(p: Record<string, unknown>, ctx: GuardContext): GuardResult | { ok: true; stepUp: boolean } | null {
  const caller = ctx.caller;
  if (!caller || caller.channel !== 'relay') return null;
  const decision = p.decision;
  const permissionId = typeof p.permissionId === 'string' ? p.permissionId : '';
  const sessionId = typeof p.id === 'string' ? p.id : '';
  if (decision === 'deny') return caller.kind === 'guest' ? refuse(GUARD_COPY.guestWrite) : { ok: true, stepUp: false };
  if (decision === 'always') {
    const step = requireRelayStepUp('always', sessionId, permissionId, p, ctx);
    return step.ok ? { ok: true, stepUp: true } : step;
  }
  if (decision !== 'allow') return refuse(GUARD_COPY.method);
  const risk = sessionId && permissionId ? ctx.stepUp?.risk(sessionId, permissionId) ?? null : null;
  if (risk === null) return refuse(GUARD_COPY.stepUpRequired);
  if (risk === 'high' || risk === 'held') {
    const step = requireRelayStepUp('allow', sessionId, permissionId, p, ctx);
    return step.ok ? { ok: true, stepUp: true } : step;
  }
  if (caller.kind === 'browser') {
    if (caller.assurance !== 'passkey' || caller.passkeyAt === undefined) return refuse(GUARD_COPY.browserPasskeyUnrecorded);
    if (!ctx.stepUp || ctx.stepUp.now() - caller.passkeyAt > LINK_HOST.passkeyFreshMs) return refuse(GUARD_COPY.passkeyStale);
  }
  if (caller.kind !== 'native' && caller.kind !== 'browser') return refuse(GUARD_COPY.guestWrite);
  return { ok: true, stepUp: false };
}

function bypassGate(mode: unknown, projectId: string | null, p: Record<string, unknown>, ctx: GuardContext): { ok: true; rest: Record<string, unknown>; stepUp?: true } | { ok: false; message: string } {
  const rest = stripCallerFields(p);
  if (mode !== 'bypass') return { ok: true, rest };
  if (ctx.caller?.channel === 'relay') {
    // Into Bypass from the relay: a Face ID step-up bound to THIS chat (challenge permission id = the chat id, text =
    // its Bypass line). Starting a new chat in Bypass has no chat yet to bind to, so it is refused (spec L2/L3 decisions).
    const sessionId = typeof p.id === 'string' && p.kind === undefined ? p.id : '';
    if (!sessionId) return { ok: false, message: GUARD_COPY.bypassOnMac };
    const step = requireRelayStepUp('bypass', sessionId, sessionId, p, ctx);
    return step.ok ? { ok: true, rest, stepUp: true } : { ok: false, message: step.message };
  }
  // IDX-1185: one constant. 'mac-only' refuses moving into Bypass and records nothing. 'face-id' is the later lane.
  if (PHONE_REMOTE.bypassFromPhone === 'mac-only') return { ok: false, message: GUARD_COPY.bypassOnMac };
  const confirmBypass = p.confirmBypass;
  const confirmed = projectId !== null && ctx.bypass ? bypassConfirmedFor(ctx.bypass.facts(), projectId) : false;
  if (!confirmed) {
    if (confirmBypass !== true || projectId === null) return { ok: false, message: GUARD_COPY.bypassConfirm };
    ctx.bypass?.confirm(projectId);
  }
  return { ok: true, rest };
}

/**
 * IDX-624: what a phone may ask the host to do. Only `PHONE_REMOTE.methods`; and inside those, nothing a phone should not
 * decide: Bypass only after its confirmation (IDX-679), no Don't ask / Auto, no terminal chats, no first use of a billed account, no Mac file paths (pictures,
 * folders outside the offered list). Returns the params to forward (defaults filled in), or why it was refused.
 */
export async function guardCall(method: string, raw: unknown, ctx: GuardContext): Promise<GuardResult> {
  if (!ALLOWED.has(method)) return refuse(GUARD_COPY.method);
  const p = record(raw);
  const relayBlock = relayPermission(method, p, ctx);
  if (relayBlock) return relayBlock;
  // A phone's own alerts: always the calling phone (a `deviceId` in the params is replaced), never another one.
  if (DEVICE_SCOPED.has(method)) {
    if (!ctx.caller) return refuse(GUARD_COPY.method);
    const { deviceId: _ignored, origin: _origin, ...rest } = p;
    return { ok: true, params: { ...rest, deviceId: ctx.caller.deviceId, ...(method === 'phone.alerts.subscribe' && ctx.caller.origin ? { origin: ctx.caller.origin } : {}) } };
  }
  switch (method) {
    case 'session.create': {
      if (typeof p.kind !== 'string' || !KINDS.has(p.kind)) return refuse(GUARD_COPY.kind);
      if (p.permissionMode !== undefined && (typeof p.permissionMode !== 'string' || !MODES.has(p.permissionMode))) return refuse(GUARD_COPY.mode);
      if (p.deferStart !== undefined) return refuse(GUARD_COPY.deferStart);
      if (p.meteredConsent !== undefined) return refuse(GUARD_COPY.metered);
      // The host maps only a `claude` kind to its account's CLI (kindFor), so the account must already be that CLI's own, and never
      // an Antigravity account (terminal-only) or one billed per token.
      if (ctx.account) {
        const acct = ctx.account(typeof p.profileId === 'string' ? p.profileId : undefined);
        if (!acct || acct.provider !== p.kind || String(acct.kind ?? '').startsWith('antigravity')) return refuse(GUARD_COPY.account);
        if (acct.metered) return refuse(GUARD_COPY.metered);
      }
      const gate = bypassGate(p.permissionMode, typeof p.projectId === 'string' ? p.projectId : null, p, ctx);
      if (!gate.ok) return refuse(gate.message);
      // Effort, fast mode (billed as extra usage) and output style stay the CLI's defaults from a phone.
      const { chatOptions: _dropped, ...rest } = gate.rest;
      return { ok: true, params: { ...rest, permissionMode: p.permissionMode ?? PHONE_REMOTE.defaultMode } };
    }
    case 'session.send': {
      const input = record(p.input);
      if (Array.isArray(input.images) && input.images.length > 0) return refuse(GUARD_COPY.images);
      const { images: _none, ...inputRest } = input;
      return { ok: true, params: { ...p, input: { ...inputRest, via: 'phone' } } };
    }
    case 'session.answerPermission': {
      if (p.mode !== undefined && (typeof p.mode !== 'string' || !MODES.has(p.mode))) return refuse(GUARD_COPY.mode);
      const answered = relayAnswer(p, ctx);
      if (answered && !answered.ok) return answered;
      const gate = bypassGate(p.mode, typeof p.id === 'string' ? ctx.bypass?.projectOf(p.id) ?? null : null, p, ctx);
      if (!gate.ok) return refuse(gate.message);
      const verified = (answered !== null && 'stepUp' in answered && answered.stepUp === true) || gate.stepUp === true;
      return verified ? { ok: true, params: gate.rest, stepUp: true } : { ok: true, params: gate.rest };
    }
    case 'session.setMode': {
      if (typeof p.mode !== 'string' || !MODES.has(p.mode)) return refuse(GUARD_COPY.mode);
      const gate = bypassGate(p.mode, typeof p.id === 'string' ? ctx.bypass?.projectOf(p.id) ?? null : null, p, ctx);
      return gate.ok ? { ok: true, params: gate.rest } : refuse(gate.message);
    }
    case 'account.models': {
      // IDX-746 P7: the New chat sheet lists models only of an account a phone may start a chat with (same rule as session.create).
      if (ctx.account) {
        const acct = ctx.account(typeof p.id === 'string' ? p.id : undefined);
        if (!acct || !KINDS.has(acct.provider) || String(acct.kind ?? '').startsWith('antigravity') || acct.metered) return refuse(GUARD_COPY.account);
      }
      return { ok: true, params: { id: p.id } };
    }
    case 'project.create': {
      const allowed = await ctx.folders();
      if (typeof p.path !== 'string' || !allowed.includes(p.path)) return refuse(GUARD_COPY.folder);
      return { ok: true, params: p };
    }
    // IDX-746 P5: cards are read from the Mac's cache; a phone cannot make the Mac re-read every folder (`refresh`).
    case 'project.cards': {
      const { refresh: _no, ...rest } = p;
      return { ok: true, params: rest };
    }
    case 'project.createSandbox':
      return { ok: true, params: { ...(typeof p.name === 'string' ? { name: p.name } : {}), asProject: true, gitInit: true } };
    default:
      return { ok: true, params: raw ?? {} };
  }
}

export const eventAllowed = (event: string): boolean => (PHONE_REMOTE.events as readonly string[]).includes(event);
