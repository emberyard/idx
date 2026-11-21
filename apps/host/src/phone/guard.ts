import type { TakeResult } from './attachments.js';
import { PHONE_REMOTE, bypassConfirmedFor, type BypassFacts } from '@idx/protocol/config';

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
  mode: 'From a phone a chat can ask first, accept edits, plan only or run without asking.',
  bypassConfirm: 'Run without asking needs your confirmation on this phone.',
  /** IDX-1185: only when `PHONE_REMOTE.bypassFromPhone === 'mac-only'`. */
  bypassOnMac: PHONE_REMOTE.copy.bypassOnMac,
  deferStart: 'Terminal chats cannot be started from a phone.',
  metered: 'This account is billed per token. Start it on the Mac the first time.',
  /** IDX-1113: a phone sends pictures as ids it got from `phone.attachment.put`, never as paths. */
  images: 'Add pictures with the picture button, not from a file path.',
  attachments: 'Pictures could not be added to this message.',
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
  /**
   * IDX-679: Bypass from a phone. `facts` are the Mac's safety prefs (read at call time), `confirm` records the project's confirmation,
   * `projectOf` finds a chat's project. Without them every Bypass needs the phone's own confirmation each time and nothing is recorded.
   */
  bypass?: { facts: () => BypassFacts; confirm: (projectId: string) => void; projectOf: (sessionId: string) => string | null } | undefined;
  caller?: { deviceId: string; origin: string | undefined } | undefined;
  /** IDX-1113: the pictures this Mac holds for phones. Without it a phone cannot send any. */
  attachments?: { take: (deviceId: string, sessionId: string, ids: readonly unknown[]) => TakeResult } | undefined;
}

/**
 * IDX-679: Bypass is allowed from a phone under the desktop's rule: it asks once per project (not at all where the project is
 * already confirmed or Always use Bypass is on). The phone's confirm step sends `confirmBypass: true`; the host records it as the
 * desktop does and strips the flag before forwarding.
 */
function bypassGate(mode: unknown, projectId: string | null, p: Record<string, unknown>, ctx: GuardContext): { ok: true; rest: Record<string, unknown> } | { ok: false; message: string } {
  const { confirmBypass, phoneName: _phoneName, phonePath: _phonePath, ...rest } = p;
  if (mode !== 'bypass') return { ok: true, rest };
  // IDX-1185: one constant. 'mac-only' refuses moving into Bypass and records nothing. IDX-1113: 'face-id' (now the default) needs the phone's `confirmBypass: true`.
  if (PHONE_REMOTE.bypassFromPhone === 'mac-only') return { ok: false, message: GUARD_COPY.bypassOnMac };
  // The phone's own confirmation is needed every time, even where the Mac already confirmed the project: nobody is at the Mac to see it.
  if (confirmBypass !== true || projectId === null) return { ok: false, message: GUARD_COPY.bypassConfirm };
  if (!(ctx.bypass ? bypassConfirmedFor(ctx.bypass.facts(), projectId) : false)) ctx.bypass?.confirm(projectId);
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
      // A phone never names a file: a raw `images` list is refused, and `attachments` are ids that this phone made.
      if (input.images !== undefined && !(Array.isArray(input.images) && input.images.length === 0)) return refuse(GUARD_COPY.images);
      const { images: _none, attachments, ...inputRest } = input;
      let paths: string[] = [];
      if (attachments !== undefined) {
        if (!Array.isArray(attachments) || typeof p.id !== 'string' || !ctx.caller || !ctx.attachments) return refuse(GUARD_COPY.attachments);
        if (attachments.length > 0) {
          const got = ctx.attachments.take(ctx.caller.deviceId, p.id, attachments);
          if (!got.ok) return refuse(got.message);
          paths = got.paths;
        }
      }
      return { ok: true, params: { ...p, input: { ...inputRest, ...(paths.length > 0 ? { images: paths } : {}), via: 'phone' } } };
    }
    case 'session.answerPermission': {
      if (p.mode !== undefined && (typeof p.mode !== 'string' || !MODES.has(p.mode))) return refuse(GUARD_COPY.mode);
      const { phoneName: _n, phonePath: _path, ...clean } = p;
      const gate = bypassGate(p.mode, typeof p.id === 'string' ? ctx.bypass?.projectOf(p.id) ?? null : null, clean, ctx);
      return gate.ok ? { ok: true, params: gate.rest } : refuse(gate.message);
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
    case 'session.quickStart': {
      // A chat with no project. Same limits as session.create. IDX-1113: Run without asking needs the phone's `confirmBypass: true`; there is no
      // project to record it on yet (the new folder is empty and made for this chat), so it is checked and dropped, nothing is stored.
      const kind = typeof p.kind === 'string' ? p.kind : 'claude';
      if (!KINDS.has(kind)) return refuse(GUARD_COPY.kind);
      if (p.permissionMode === 'bypass') {
        if (PHONE_REMOTE.bypassFromPhone === 'mac-only') return refuse(GUARD_COPY.bypassOnMac);
        if (p.confirmBypass !== true) return refuse(GUARD_COPY.bypassConfirm);
      }
      if (p.permissionMode !== undefined && (typeof p.permissionMode !== 'string' || !MODES.has(p.permissionMode))) return refuse(GUARD_COPY.mode);
      if (p.meteredConsent !== undefined) return refuse(GUARD_COPY.metered);
      if (ctx.account && typeof p.profileId === 'string') {
        const acct = ctx.account(p.profileId);
        if (!acct || acct.provider !== kind || String(acct.kind ?? '').startsWith('antigravity')) return refuse(GUARD_COPY.account);
        if (acct.metered) return refuse(GUARD_COPY.metered);
      }
      return {
        ok: true,
        params: {
          kind,
          permissionMode: p.permissionMode ?? PHONE_REMOTE.defaultMode,
          ...(typeof p.profileId === 'string' ? { profileId: p.profileId } : {}),
          ...(typeof p.model === 'string' && p.model ? { model: p.model } : {}),
          ...(typeof p.firstPrompt === 'string' ? { firstPrompt: p.firstPrompt } : {}),
        },
      };
    }
    case 'project.createSandbox':
      return { ok: true, params: { ...(typeof p.name === 'string' ? { name: p.name } : {}), asProject: true, gitInit: true } };
    default:
      return { ok: true, params: raw ?? {} };
  }
}

export const eventAllowed = (event: string): boolean => (PHONE_REMOTE.events as readonly string[]).includes(event);
