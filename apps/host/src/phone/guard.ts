import { PHONE_REMOTE } from '@idx/protocol/config';

export type GuardResult = { ok: true; params: unknown } | { ok: false; message: string };

const ALLOWED = new Set<string>(PHONE_REMOTE.methods);
const DEVICE_SCOPED = new Set<string>(PHONE_REMOTE.deviceScoped);
const KINDS = new Set<string>(PHONE_REMOTE.kinds);
const MODES = new Set<string>(PHONE_REMOTE.modes);

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const refuse = (message: string): GuardResult => ({ ok: false, message });

export const GUARD_COPY = {
  method: 'This is not available from a phone.',
  kind: 'This kind of chat cannot be started from a phone.',
  mode: 'From a phone a chat can only ask, accept edits or plan.',
  deferStart: 'Terminal chats cannot be started from a phone.',
  metered: 'This account is billed per token. Start it on the Mac the first time.',
  images: 'Pictures cannot be sent from a phone yet.',
  folder: 'Pick a folder from the list.',
  account: 'This account cannot start this kind of chat from a phone.',
} as const;

/** What the guard needs to know about an account (null = no such account). */
export interface GuardAccount { provider: string; kind?: string | undefined; metered?: boolean | undefined }
export interface GuardContext {
  folders: () => Promise<readonly string[]>;
  /** The account a new chat would run on (`undefined` id = the default account). */
  account?: ((id: string | undefined) => GuardAccount | null) | undefined;
  /** IDX-624 S2: the paired phone making the call (from its cookie, never from params) and its checked page Origin. */
  caller?: { deviceId: string; origin: string | undefined } | undefined;
}

/**
 * IDX-624: what a phone may ask the host to do. Only `PHONE_REMOTE.methods`; and inside those, nothing a phone should not
 * decide: no Bypass / Don't ask / Auto, no terminal chats, no first use of a billed account, no Mac file paths (pictures,
 * folders outside the offered list). Returns the params to forward (defaults filled in), or why it was refused.
 */
export async function guardCall(method: string, raw: unknown, ctx: GuardContext): Promise<GuardResult> {
  if (!ALLOWED.has(method)) return refuse(GUARD_COPY.method);
  const p = record(raw);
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
      // Effort, fast mode (billed as extra usage) and output style stay the CLI's defaults from a phone.
      const { chatOptions: _dropped, ...rest } = p;
      return { ok: true, params: { ...rest, permissionMode: p.permissionMode ?? PHONE_REMOTE.defaultMode } };
    }
    case 'session.send': {
      const input = record(p.input);
      if (Array.isArray(input.images) && input.images.length > 0) return refuse(GUARD_COPY.images);
      const { images: _none, ...inputRest } = input;
      return { ok: true, params: { ...p, input: inputRest } };
    }
    case 'session.answerPermission': {
      if (p.mode !== undefined && (typeof p.mode !== 'string' || !MODES.has(p.mode))) return refuse(GUARD_COPY.mode);
      return { ok: true, params: p };
    }
    case 'project.create': {
      const allowed = await ctx.folders();
      if (typeof p.path !== 'string' || !allowed.includes(p.path)) return refuse(GUARD_COPY.folder);
      return { ok: true, params: p };
    }
    case 'project.createSandbox':
      return { ok: true, params: { ...(typeof p.name === 'string' ? { name: p.name } : {}), asProject: true, gitInit: true } };
    default:
      return { ok: true, params: raw ?? {} };
  }
}

export const eventAllowed = (event: string): boolean => (PHONE_REMOTE.events as readonly string[]).includes(event);
