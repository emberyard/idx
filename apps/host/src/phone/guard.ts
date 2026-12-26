import type { TakeResult } from './attachments.js';
import { nameHintOf } from '@idx/protocol/name-hint';
import type { StepUpTarget } from './step-up.js';
import { terminalSendRefusal, type TerminalFacts } from './terminal-send.js';
import { ModelPicksSetMark, ModelPicksSetStar } from '@idx/protocol/schemas';
import { cursorModelBilled, phoneModelRefusal, type PhoneModelRow, type PhoneModelWhy } from '@idx/protocol/phone-model';
import { PHONE_REMOTE, SEND_LATENCY, bypassConfirmedFor, type BypassFacts } from '@idx/protocol/config';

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
  mode: 'From a phone a chat can use Ask first, Edits only, Plan only or Run without asking.',
  bypassConfirm: 'Run without asking needs your confirmation on this phone.',
  /** IDX-1185 / IDX-1335: the Mac's "Run without asking from the phone" switch is off (or the constant is 'mac-only'). */
  bypassOnMac: PHONE_REMOTE.copy.bypassOnMac,
  bypassStepUpFailed: PHONE_REMOTE.copy.bypassStepUpFailed,
  deferStart: 'Terminal chats cannot be started from a phone.',
  metered: 'This account is billed per token. Start it on the Mac the first time.',
  /** IDX-1113: a phone sends pictures as ids it got from `phone.attachment.put`, never as paths. */
  images: 'Add pictures with the picture button, not from a file path.',
  attachments: 'Pictures could not be added to this message.',
  folder: 'Pick a folder from the list.',
  /** IDX-1592: a chat name must have words and fit `PHONE_REMOTE.titleMaxChars`. */
  title: `A chat name needs 1 to ${PHONE_REMOTE.titleMaxChars} characters.`,
  account: 'This account cannot start this kind of chat from a phone.',
  /** IDX-2057: a favourite or mark that is not one a phone may set. */
  picks: 'That model cannot be marked from a phone.',
  /** IDX-1689: switching the model of a started chat. One sentence per refusal; moving a chat to another account stays on the Mac. */
  model: {
    kind: 'This kind of chat cannot change its model from a phone.',
    terminal: 'A chat open in a terminal cannot change its model from a phone.',
    account: 'This chat\'s account cannot change its model from a phone.',
    antigravity: 'Antigravity chats cannot change their model from a phone.',
    metered: 'This account is billed per token. Change its model on the Mac.',
    unlisted: 'Pick a model from the list this chat\'s agent offers.',
    billed: 'This model is billed per token. Pick it on the Mac.',
  } satisfies Record<PhoneModelWhy, string>,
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
  /**
   * IDX-1335 (finding 5): Run without asking from a phone. `allowed` = the Mac's switch in Settings ▸ Phone (on by default);
   * `hasKey` = this phone registered a step-up key when it paired; `verify` checks the signed single-use challenge for this action and target.
   * Absent = the switch is on and no phone has a key (the `confirmBypass: true` rule).
   */
  stepUp?: { allowed: () => boolean; hasKey: (deviceId: string) => boolean; verify: (deviceId: string, target: StepUpTarget, proof: unknown) => boolean } | undefined;
  caller?: { deviceId: string; origin: string | undefined } | undefined;
  /** IDX-1662: facts about a chat open as a Claude terminal (null = not one). A send to it gets the terminal rules (first-character commands, modes, billed accounts). */
  terminalChat?: ((sessionId: string) => TerminalFacts | null) | undefined;
  /** IDX-1113: the pictures this Mac holds for phones. Without it a phone cannot send any. */
  attachments?: { take: (deviceId: string, sessionId: string, ids: readonly unknown[]) => TakeResult } | undefined;
  /**
   * IDX-1689: what the guard needs to judge a model change on a started chat: the chat (its CLI, its account, whether it is open as a terminal)
   * and the CLI's own remembered model list for that account (read from the Mac's cache, never a probe). Absent = a phone cannot change models.
   */
  modelChange?: {
    chat: (sessionId: string) => { kind: string; profileId: string; terminal: boolean } | null;
    models: (profileId: string) => Promise<readonly PhoneModelRow[]>;
  } | undefined;
}

/**
 * IDX-679 / IDX-1335 (security review finding 5): Bypass from a phone. The Mac's "Run without asking from the phone" switch (on unless the
 * person turned it off) decides whether a phone may at all. A phone that registered a step-up key when it paired must send a step-up proof
 * (`stepUp: { id, signature }`) for this phone, this action and this target, which the Mac verifies against the challenge it issued; its
 * `confirmBypass: true` alone is refused. A phone without a key keeps the rule every released phone uses: `confirmBypass: true`, sent after the
 * person confirmed on the phone. The proof fields are stripped before forwarding. Where the project is not yet confirmed for Bypass, the
 * phone's confirmation records it as the desktop's does. `needsProject`: the call must name a known project (not so for a quick chat).
 */
function bypassGate(mode: unknown, target: StepUpTarget | null, projectId: string | null, p: Record<string, unknown>, ctx: GuardContext, needsProject = true): { ok: true; rest: Record<string, unknown> } | { ok: false; message: string } {
  const { confirmBypass, stepUp: proof, phoneName: _phoneName, phonePath: _phonePath, ...rest } = p;
  if (mode !== 'bypass') return { ok: true, rest };
  // IDX-1185: the constant 'mac-only' refuses moving into Bypass from any phone; so does the Mac's switch when turned off.
  if (PHONE_REMOTE.bypassFromPhone === 'mac-only' || (ctx.stepUp && !ctx.stepUp.allowed())) return { ok: false, message: GUARD_COPY.bypassOnMac };
  if (needsProject && projectId === null) return { ok: false, message: GUARD_COPY.bypassConfirm };
  const keyed = ctx.stepUp !== undefined && ctx.caller !== undefined && ctx.stepUp.hasKey(ctx.caller.deviceId);
  if (keyed) {
    if (target === null || proof === undefined) return { ok: false, message: GUARD_COPY.bypassConfirm };
    if (!ctx.stepUp!.verify(ctx.caller!.deviceId, target, proof)) return { ok: false, message: GUARD_COPY.bypassStepUpFailed };
  } else if (confirmBypass !== true) {
    // The phone's own confirmation is needed every time, even where the Mac already confirmed the project: nobody is at the Mac to see it.
    return { ok: false, message: GUARD_COPY.bypassConfirm };
  }
  if (projectId !== null && !(ctx.bypass ? bypassConfirmedFor(ctx.bypass.facts(), projectId) : false)) ctx.bypass?.confirm(projectId);
  return { ok: true, rest };
}

/**
 * A new chat may not start on a billed Cursor model (its account is not marked as billed, the model is). Only a model named by the phone is
 * judged here, from the account's remembered list. With no name the host never applies a billed remembered model (`rememberedModel`).
 */
async function newChatModelRefusal(kind: string, profileId: unknown, model: unknown, ctx: GuardContext): Promise<string | null> {
  if (kind !== 'cursor' || typeof model !== 'string' || model === '') return null;
  const models = typeof profileId === 'string' && ctx.modelChange ? await ctx.modelChange.models(profileId).catch(() => [] as PhoneModelRow[]) : [];
  const row = models.find((m) => m.value === model);
  if (!row) return GUARD_COPY.model.unlisted;
  return cursorModelBilled(row.description) ? GUARD_COPY.model.billed : null;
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
      const billed = await newChatModelRefusal(p.kind, p.profileId, p.model, ctx);
      if (billed) return refuse(billed);
      const projectId = typeof p.projectId === 'string' ? p.projectId : null;
      const gate = bypassGate(p.permissionMode, projectId === null ? null : { action: 'create', target: projectId }, projectId, p, ctx);
      if (!gate.ok) return refuse(gate.message);
      // Effort, fast mode (billed as extra usage) and output style stay the CLI's defaults from a phone.
      const { chatOptions: _dropped, ...rest } = gate.rest;
      return { ok: true, params: { ...rest, permissionMode: p.permissionMode ?? PHONE_REMOTE.defaultMode } };
    }
    case 'session.send': {
      const input = record(p.input);
      if (typeof input.text === 'string' && input.text.length > SEND_LATENCY.phoneMaxChars) return refuse(SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars));
      // IDX-1662: words typed into a terminal reach the CLI's own input line: the same refusals the host repeats at the moment of typing.
      if (typeof p.id === 'string' && typeof input.text === 'string' && ctx.terminalChat) {
        const facts = ctx.terminalChat(p.id);
        const why = facts ? terminalSendRefusal(input.text, facts) : null;
        if (why) return refuse(why);
      }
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
    // ticket 1921: a phone has no Stop for one helper, so its Stop ends them all, as before.
    // ticket 1941: the two All chats params are for the Mac's windows; a phone's search stays what it was.
    case 'session.search': {
      const { perChat: _perChat, projectIds: _projectIds, ...rest } = p;
      return { ok: true, params: rest };
    }
    case 'session.interrupt': return { ok: true, params: { ...p, everything: true } };
    case 'session.answerPermission': {
      if (p.mode !== undefined && (typeof p.mode !== 'string' || !MODES.has(p.mode))) return refuse(GUARD_COPY.mode);
      const { phoneName: _n, phonePath: _path, ...clean } = p;
      const target: StepUpTarget | null = typeof p.permissionId === 'string' ? { action: 'answer', target: p.permissionId } : null;
      const gate = bypassGate(p.mode, target, typeof p.id === 'string' ? ctx.bypass?.projectOf(p.id) ?? null : null, clean, ctx);
      return gate.ok ? { ok: true, params: gate.rest } : refuse(gate.message);
    }
    case 'session.setMode': {
      if (typeof p.mode !== 'string' || !MODES.has(p.mode)) return refuse(GUARD_COPY.mode);
      const target: StepUpTarget | null = typeof p.id === 'string' ? { action: 'setMode', target: p.id } : null;
      const gate = bypassGate(p.mode, target, typeof p.id === 'string' ? ctx.bypass?.projectOf(p.id) ?? null : null, p, ctx);
      return gate.ok ? { ok: true, params: gate.rest } : refuse(gate.message);
    }
    // IDX-1689: a started chat may switch to another model of its OWN CLI and account, from that CLI's own list. Never a billed model, a
    // billed account, a terminal or Antigravity chat; moving the chat to another account is not offered. Only the two named fields go on.
    case 'session.setModel': {
      if (typeof p.id !== 'string' || typeof p.model !== 'string' || p.model.length === 0 || p.model.length > PHONE_REMOTE.modelMaxChars) return refuse(GUARD_COPY.model.unlisted);
      if (!ctx.modelChange) return refuse(GUARD_COPY.method);
      const chat = ctx.modelChange.chat(p.id);
      if (!chat) return refuse(GUARD_COPY.model.kind);
      const account = ctx.account ? ctx.account(chat.profileId) : null;
      const models = account ? await ctx.modelChange.models(chat.profileId).catch(() => [] as PhoneModelRow[]) : [];
      const why = phoneModelRefusal({ kind: chat.kind, terminal: chat.terminal, account, models, model: p.model });
      return why ? refuse(GUARD_COPY.model[why]) : { ok: true, params: { id: p.id, model: p.model } };
    }
    case 'account.models': {
      // IDX-746 P7: the New chat sheet lists models only of an account a phone may start a chat with (same rule as session.create).
      if (ctx.account) {
        const acct = ctx.account(typeof p.id === 'string' ? p.id : undefined);
        if (!acct || !KINDS.has(acct.provider) || String(acct.kind ?? '').startsWith('antigravity') || acct.metered) return refuse(GUARD_COPY.account);
      }
      return { ok: true, params: { id: p.id } };
    }
    // IDX-1530: a phone may only ask for the one fresh read of ONE account, as Details does; never the all-accounts Re-check.
    // ticket 1904: a list of who works for whom, for every chat this phone already lists; it takes nothing from the phone.
    case 'orchestration.links': return { ok: true, params: {} };
    case 'usage.recheck': {
      if (typeof p.accountId !== 'string') return refuse(GUARD_COPY.account);
      return { ok: true, params: { accountId: p.accountId, reason: 'details' } };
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
      // A chat with no project. Same limits as session.create. IDX-1335: Run without asking follows the same gate (switch, then the key's proof or `confirmBypass: true`); there is
      // no project to record it on yet (the new folder is empty and made for this chat), so it is checked and dropped, nothing is stored.
      const kind = typeof p.kind === 'string' ? p.kind : 'claude';
      if (!KINDS.has(kind)) return refuse(GUARD_COPY.kind);
      const gate = bypassGate(p.permissionMode, { action: 'quickStart', target: 'new' }, null, p, ctx, false);
      if (!gate.ok) return refuse(gate.message);
      if (p.permissionMode !== undefined && (typeof p.permissionMode !== 'string' || !MODES.has(p.permissionMode))) return refuse(GUARD_COPY.mode);
      if (p.meteredConsent !== undefined) return refuse(GUARD_COPY.metered);
      // IDX-1731: no profileId = the host's default account (session.create does the same); it is checked like a named one, so a
      // billed or Antigravity default account cannot be started from a phone by leaving the account out.
      if (ctx.account) {
        const acct = ctx.account(typeof p.profileId === 'string' ? p.profileId : undefined);
        if (!acct || acct.provider !== kind || String(acct.kind ?? '').startsWith('antigravity')) return refuse(GUARD_COPY.account);
        if (acct.metered) return refuse(GUARD_COPY.metered);
      }
      const billed = await newChatModelRefusal(kind, p.profileId, p.model, ctx);
      if (billed) return refuse(billed);
      return {
        ok: true,
        params: {
          kind,
          permissionMode: p.permissionMode ?? PHONE_REMOTE.defaultMode,
          ...(typeof p.profileId === 'string' ? { profileId: p.profileId } : {}),
          ...(typeof p.model === 'string' && p.model ? { model: p.model } : {}),
          ...(typeof p.firstPrompt === 'string' ? { firstPrompt: nameHintOf(p.firstPrompt) } : {}),
        },
      };
    }
    // IDX-2057: the favourites and uncensored marks, for the agents a phone can start only. The schema is strict and the params are rebuilt
    // from the named fields, so nothing else reaches the host.
    case 'modelPicks.get': return { ok: true, params: {} };
    case 'modelPicks.setStar':
    case 'modelPicks.setMark': {
      const schema = method === 'modelPicks.setStar' ? ModelPicksSetStar : ModelPicksSetMark;
      const got = schema.safeParse({ agent: p.agent, model: p.model, ...(method === 'modelPicks.setStar' ? { on: p.on } : { mark: p.mark }) });
      return got.success && KINDS.has(got.data.agent) ? { ok: true, params: got.data } : refuse(GUARD_COPY.picks);
    }
    // IDX-1592: the chat menu. Each case keeps only the named, typed fields, so nothing else can ride along.
    case 'session.rename': {
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      if (typeof p.id !== 'string' || title.length === 0 || title.length > PHONE_REMOTE.titleMaxChars) return refuse(GUARD_COPY.title);
      return { ok: true, params: { id: p.id, title } };
    }
    case 'session.setPinned':
      if (typeof p.id !== 'string' || typeof p.pinned !== 'boolean') return refuse(GUARD_COPY.method);
      return { ok: true, params: { id: p.id, pinned: p.pinned } };
    case 'session.unarchive':
      if (typeof p.id !== 'string') return refuse(GUARD_COPY.method);
      return { ok: true, params: { id: p.id } };
    // IDX-1899: one stored output by chat, message and tool call; nothing else rides along.
    case 'session.toolOutput':
      if (typeof p.id !== 'string' || typeof p.messageId !== 'string' || typeof p.toolUseId !== 'string') return refuse(GUARD_COPY.method);
      return { ok: true, params: { id: p.id, messageId: p.messageId, toolUseId: p.toolUseId } };
    case 'project.createSandbox':
      return { ok: true, params: { ...(typeof p.name === 'string' ? { name: p.name } : {}), asProject: true, gitInit: true } };
    default:
      return { ok: true, params: raw ?? {} };
  }
}

export const eventAllowed = (event: string): boolean => (PHONE_REMOTE.events as readonly string[]).includes(event);
