import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { APPROVALS, DATA_PERMISSIONS, type ApprovalLevel } from '@idx/protocol/config';
import { type Judgement, approvalForCommand, judgeTool, summarizeTool, worseLevel } from '@idx/protocol/approvals';
import { bypassVerdict, heldSteps, type BypassContext, type BypassNotice, type BypassVerdict } from '@idx/protocol/bypass-policy';
import { BYPASS_HELD, heldKeyLabel } from '@idx/protocol/config-bypass';
import { REVIEW } from '@idx/protocol/config-review';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { AWAY_ANSWER, awayAnswers, classifyWaiting, isAway, type AwayKind, type AwayPresence } from '@idx/protocol/config-away';
import type { HostSettings, PermissionRisk } from '@idx/protocol/schemas';
import { SHIP_HOLD_RULE, shipHoldReason } from '../git/ship-hold.js';
import { hideSecrets, hideSecretsIn } from '@idx/protocol/secret-mask';
import { SELF_KILL } from '@idx/protocol/config-self-kill';
import { foldSelfKillNotices } from '@idx/protocol/self-kill';

/** ticket 179: what happened to one request. `asked` = waiting for the user (a card is showing). */
export type ApprovalOutcome = 'asked' | 'held' | 'allowed-away' | 'allowed-timeout' | 'allowed-bypass' | 'you-allowed' | 'you-denied' | 'away-chose';
export interface ApprovalEntry {
  id: string; ts: number; sessionId: string; tool: string; summary: string;
  level: ApprovalLevel; ruleId: string; reason: string; outcome: ApprovalOutcome;
  /** IDX-739: held by the Bypass held list (its learn key) and the chat's project. */
  bypassKey?: string | undefined; projectId?: string | undefined; learnable?: boolean | undefined;
  via?: 'phone' | 'sidebar' | undefined; always?: boolean | undefined;
  /** IDX-916: the risky kinds this request did in Bypass without a card (it ran and the person was told). */
  notices?: BypassNotice[] | undefined;
  /** IDX-1166: held because the chat's ship hold is on (the agent's own push or PR write while a fix from failed checks runs). Held in every mode. */
  shipHold?: boolean | undefined;
  /** IDX-1719: held because the command would stop one of IDX's own processes (a kill by name that matches the app, a window, the host). Held in every mode. */
  selfKill?: boolean | undefined;
  /**
   * IDX-1726: Run without asking (Bypass, Autonomous) never holds a kill. A kill that would hit one of IDX's own processes ran and the person
   * was warned (`warned`, with `hits` = which IDX process); a kill IDX could not evaluate ran with a quiet row only (`warned` false). Not held.
   */
  selfKillWarned?: { warned: boolean; hits?: string | undefined; pid?: number | undefined; /** IDX-1729: the held-list notice keys folded into the one notice shown (the audit keeps both facts). */ alsoMatched?: string[] | undefined } | undefined;
}

/** IDX-916: one request that ran in Bypass with something risky in it: what the notices (chat line, phone, email, log) are made of. */
export interface BypassRan { id: string; ts: number; sessionId: string; projectId?: string | undefined; tool: string; command: string; notices: BypassNotice[]; why?: string | undefined }

/** IDX-739: "Stop asking for <label> in this project?", made once after enough Allows of one held kind. */
export interface BypassOffer { projectId: string; key: string; label: string }
/** IDX-739: what bypassAllows decided. `false` = a card waits (held, or not Bypass); `quiet` = allowed with no row; `noted` = allowed with a row (a risky kind, a learned hold, a plan). */
export type BypassAnswer = false | 'quiet' | 'noted';

export interface ApprovalDeps {
  now(): number;
  log(message: string): void;
  settings: { get(): HostSettings; set?: ((p: Partial<HostSettings>) => HostSettings) | undefined };
  home: string;
  /** Where the decisions are kept (`approvals.jsonl`); null = memory only. */
  file: string | null;
  /** The chat's folder and permission mode; undefined = unknown chat (no judging). */
  session(sessionId: string): { cwd: string; mode: string; projectId?: string | undefined } | undefined;
  /** Real path of an absolute path (symlinks followed). */
  resolvePath?: ((p: string) => string) | undefined;
  /** Allow once; rejects when the request was already answered. IDX-1183: `rule` = the words of the setting that answered, for the chat's decision line. */
  allow(sessionId: string, permissionId: string, rule?: string): Promise<unknown>;
  timers?: { set(fn: () => void, ms: number): unknown; clear(t: unknown): void } | undefined;
  /** IDX-742: Labs ▸ Answer for me when away, for the chat's project. Absent = the feature is off. */
  awayAllowed?: ((projectId: string | undefined) => boolean) | undefined;
  /** IDX-742: answer a question / plan for the person (allow, with the chosen answers or plan mode); rejects when already answered. */
  answerAway?: ((sessionId: string, permissionId: string, extra: { answers?: Record<string, string | string[]>; mode?: string }) => Promise<unknown>) | undefined;
  /** IDX-742: leave the visible note in the chat ("IDX chose 'X' because you were away"). */
  noteAway?: ((sessionId: string, permissionId: string, what: string) => void) | undefined;
  /** IDX-916: a risky request ran in Bypass without a card: tell the person (phone alert, email, the What Bypass did log). */
  ran?: ((r: BypassRan) => void) | undefined;
  /** IDX-1166 (wave 5, 6.5 #2): the chat's ship hold is on: its own `git push` and `gh pr create|edit|merge|ready` are held as High risk in every mode, Bypass included. */
  shipHeld?: ((sessionId: string) => boolean) | undefined;
  /** IDX-1719: the words when this request would stop one of IDX's own processes (read against the live process list), else null. Held in every mode, Bypass and Autonomous included. */
  selfKill?: ((tool: string, input: unknown) => string | null) | undefined;
  /** IDX-1726: what Run without asking warns about (definite = kind is not `unreadable`), never holds. */
  selfKillWarn?: ((tool: string, input: unknown) => { kind: string; reason: string; pid?: number | undefined } | null) | undefined;
}

/**
 * ticket 179: smart approvals. Judges every permission request of a chat that is not on Full access; answers SAFE ones
 * itself when the user is away or does not answer in time; never answers SERIOUS ones. Window focus is reported by the
 * renderers (`setFocus`). Every decision is kept (memory ring + `approvals.jsonl`).
 */
export class ApprovalService {
  readonly #entries = new Map<string, ApprovalEntry>();
  readonly #focus = new Map<string, { focused: boolean; sessionId: string | null }>();
  readonly #timers = new Map<string, unknown>();
  readonly #awayTimers = new Map<string, unknown>();
  /** When a paired phone last read or acted on a chat: the person is on it there, so Answer for me waits again. */
  readonly #phoneLooked = new Map<string, number>();
  phoneLooked(sessionId: string): void { this.#phoneLooked.set(sessionId, this.d.now()); }
  readonly #t: NonNullable<ApprovalDeps['timers']>;

  constructor(private readonly d: ApprovalDeps) {
    this.#t = d.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
    this.#load();
  }

  /** IDX-742: desktop main's presence report (idle time, locked, asleep, a window in front). */
  #presence: AwayPresence | null = null;
  presence(p: Omit<AwayPresence, 'at' | 'appFocused'> & { appFocused?: boolean | undefined }): void { this.#presence = { ...p, appFocused: p.appFocused ?? false, at: this.d.now() }; }
  /** IDX-742: is the person away right now (presence when fresh, else the windows' focus reports)? */
  away(): boolean { return isAway({ presence: this.#presence, windowFocused: this.#appFocused(), now: this.d.now() }); }

  /**
   * IDX-742: a question or plan is waiting. Critical ones (a tool approval, anything held, a form, money / delete / secret words, a
   * question with no options) are never touched and wait for the person as before. A non-critical one with a recommended or first
   * option is answered by IDX once the wait has passed while the person is away. Returns the kind for the log.
   */
  watchAway(sessionId: string, permission: { id: string; tool: string; input: unknown; isQuestion?: boolean | undefined; elicitation?: unknown }): AwayKind {
    const info = this.d.session(sessionId);
    const kind = classifyWaiting({ ...permission, tool: APPROVALS.toolAlias[permission.tool] ?? permission.tool });
    // Security review 22 Nov, finding 24: a plan is never approved for the person (approving moves the chat to Accept edits). Only a
    // simple question with options is answered, and with its first option, never the one the agent labelled Recommended.
    if (!info || kind !== 'choice' || !(this.d.awayAllowed?.(info.projectId) ?? false)) return kind;
    const minutes = this.d.settings.get().approvalAwayMinutes ?? AWAY_ANSWER.defaultMinutes;
    if (minutes <= AWAY_ANSWER.offMinutes) return kind;
    this.#awayTimer(sessionId, permission, kind, minutes * AWAY_ANSWER.minuteMs);
    return kind;
  }

  #awayTimer(sessionId: string, permission: { id: string; tool: string; input: unknown }, kind: 'choice', ms: number): void {
    const old = this.#awayTimers.get(permission.id);
    if (old !== undefined) this.#t.clear(old);
    this.#awayTimers.set(permission.id, this.#t.set(() => this.#awayDue(sessionId, permission, kind), ms));
  }

  #awayDue(sessionId: string, permission: { id: string; tool: string; input: unknown }, kind: 'choice'): void {
    this.#awayTimers.delete(permission.id);
    const info = this.d.session(sessionId);
    if (!info || !(this.d.awayAllowed?.(info.projectId) ?? false)) return; // switched off (or the chat is gone) while it waited
    if (!this.away()) { this.#awayTimer(sessionId, permission, kind, AWAY_ANSWER.recheckMs); return; }
    // Opened on the phone: the whole wait starts again from the phone's last look.
    const wait = (this.d.settings.get().approvalAwayMinutes ?? AWAY_ANSWER.defaultMinutes) * AWAY_ANSWER.minuteMs;
    const left = (this.#phoneLooked.get(sessionId) ?? -Infinity) + wait - this.d.now();
    if (left > 0) { this.#awayTimer(sessionId, permission, kind, left); return; }
    const a = awayAnswers(permission.input);
    const pick = a ? { extra: { answers: a.answers }, what: a.what } : null;
    if (!pick || !this.d.answerAway) return;
    const prior = this.#entries.get(permission.id);
    this.d.answerAway(sessionId, permission.id, pick.extra).then(() => {
      this.#record({
        id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: pick.what, level: 'safe', ruleId: 'away.chose', reason: AWAY_ANSWER.copy.noteReason, outcome: 'away-chose',
        ...(info.projectId === undefined ? {} : { projectId: info.projectId }), ...(prior?.via ? { via: prior.via } : {}),
      });
      try { this.d.noteAway?.(sessionId, permission.id, pick.what); } catch (err) { this.d.log(`away note failed: ${String(err)}`); }
    }).catch(() => { /* answered meanwhile */ });
  }

  setFocus(windowId: string, focused: boolean, sessionId: string | null): void { this.#focus.set(windowId, { focused, sessionId }); }
  #appFocused(): boolean { return [...this.#focus.values()].some((f) => f.focused); }

  entries(): ApprovalEntry[] { return [...this.#entries.values()].sort((a, b) => b.ts - a.ts).slice(0, APPROVALS.logMax); }

  judge(tool: string, input: unknown, cwd: string): Judgement {
    const ctx = { cwd, home: this.d.home, resolvePath: this.d.resolvePath };
    const read = judgeTool(tool, input, ctx);
    // A shell line is never rated below what the card would call it (cd, bash -c, deletes, unknown commands).
    const command = tool === 'Bash' && typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command : null;
    const raised = command ? approvalForCommand(command, ctx) : null;
    const j = raised && worseLevel(read.level, raised.level) !== read.level ? { ...read, level: raised.level, reason: raised.reason } : read;
    return (this.d.settings.get().approvalAlwaysAsk ?? []).includes(j.ruleId)
      ? { level: 'serious', ruleId: j.ruleId, reason: 'You asked to always be asked for this kind' } : j;
  }

  /** IDX-585: the verdict shown on the card, the rail and the sidebar row. Questions, plans and forms are for the person, not "risky", so they carry none. */
  riskOf(sessionId: string, permission: { tool: string; input: unknown; isQuestion?: boolean | undefined; elicitation?: unknown }): PermissionRisk | undefined {
    if (permission.elicitation !== undefined || permission.isQuestion === true || (APPROVALS.contentTools as readonly string[]).includes(permission.tool)) return undefined;
    const info = this.d.session(sessionId);
    if (!info) return undefined;
    const held = this.#shipHold(sessionId, permission.tool, permission.input);
    if (held !== null) return { level: 'serious', reason: held, ruleId: SHIP_HOLD_RULE };
    const stops = this.#selfKill(permission.tool, permission.input, sessionId);
    if (stops !== null) return { level: 'serious', reason: stops, ruleId: SELF_KILL.ruleId };
    const j = this.judge(permission.tool, permission.input, info.cwd);
    return { level: j.level, reason: j.reason, ruleId: j.ruleId };
  }

  /** IDX-1166: the reason this request is held by the chat's ship hold, or null. Never throws. A lookup that fails counts as "on": a push waits rather than slips through. */
  #shipHold(sessionId: string, tool: string, input: unknown): string | null {
    let held = false;
    try { held = this.d.shipHeld?.(sessionId) ?? false; } catch { held = true; }
    try { return shipHoldReason(held, tool, input); } catch { return null; }
  }

  /** IDX-1719: the reason this request is held because it would stop IDX itself, or null. A check that fails holds. */
  #selfKill(tool: string, input: unknown, sessionId: string): string | null {
    // IDX-1726: Run without asking (Bypass, Autonomous) never holds a kill: it warns and audits instead (`bypassAllows`). The asking modes still hold.
    if (this.d.session(sessionId)?.mode === 'bypass') return null;
    try { return this.d.selfKill?.(tool, input) ?? null; } catch { return SELF_KILL.copy.unreadable; }
  }

  /** IDX-739: the Bypass verdict for a request in this chat (settings applied: the kinds set to Hold and ask, "Always ask for this kind"). */
  bypassVerdict(tool: string, input: unknown, cwd: string): BypassVerdict { return bypassVerdict(tool, input, this.#bypassContext(cwd)); }

  heldSteps(tool: string, input: unknown, cwd: string): BypassVerdict[] { return heldSteps(tool, input, this.#bypassContext(cwd)); }

  #bypassContext(cwd: string): BypassContext {
    const s = this.d.settings.get();
    // IDX-916: secrets are always looked for; the secret kind's own row decides whether it waits or runs and is reported.
    return { cwd, home: this.d.home, resolvePath: this.d.resolvePath, askSecrets: true, alwaysAsk: s.approvalAlwaysAsk ?? [], heldCategories: s.approvalBypassHeld ?? BYPASS_HELD.defaultHeld };
  }

  /**
   * IDX-916: a risky request ran in Bypass without a card (Claude reports it from its PreToolUse callback; Grok, Gemini and Cursor
   * through `bypassAllows`). Kept in the log with its kinds and handed to the notifier. Never throws.
   */
  ranInBypass(sessionId: string, r: { id: string; tool: string; input: unknown; notices: readonly BypassNotice[] }): void {
    if (r.notices.length === 0) return;
    const self = r.notices.find((n) => n.ruleId === SELF_KILL.ruleId);
    const info = this.d.session(sessionId);
    const notices = [...r.notices];
    const first = notices[0]!;
    if (!this.#entries.has(r.id)) {
      this.#record({
        id: r.id, ts: this.d.now(), sessionId, tool: r.tool, summary: summarizeTool(r.tool, r.input), level: 'serious', ruleId: first.ruleId, reason: first.reason, outcome: 'allowed-bypass', notices, ...(self ? { selfKillWarned: { warned: true, hits: self.reason } } : {}),
        ...(info?.projectId === undefined ? {} : { projectId: info.projectId }),
      });
    }
    const input = typeof r.input === 'object' && r.input !== null ? r.input as Record<string, unknown> : {};
    const command = typeof input.command === 'string' ? hideSecrets(input.command) : summarizeTool(r.tool, r.input);
    // IDX-933: the agent's own reason for the step (Claude's Bash `description`), quoted in the email.
    const why = typeof input.description === 'string' && input.description.trim() !== '' ? hideSecrets(input.description.trim()) : undefined;
    try {
      this.d.ran?.({ id: r.id, ts: this.d.now(), sessionId, ...(info?.projectId === undefined ? {} : { projectId: info.projectId }), tool: r.tool, command, notices, ...(why ? { why } : {}) });
    } catch (err) { this.d.log(`bypass notice failed: ${String(err)}`); }
  }

  /** IDX-1729: Claude let a kill through that IDX could not evaluate: the same quiet audit row `bypassAllows` writes for the other CLIs. Never throws. */
  selfKillUnsure(sessionId: string, r: { id: string; tool: string; input: unknown }): void {
    if (this.#entries.has(r.id)) return;
    const info = this.d.session(sessionId);
    this.#record({
      id: r.id, ts: this.d.now(), sessionId, tool: r.tool, summary: summarizeTool(r.tool, r.input), level: 'caution', ruleId: SELF_KILL.ruleId, reason: SELF_KILL.copy.unreadable,
      outcome: 'allowed-bypass', selfKillWarned: { warned: false }, ...(info?.projectId === undefined ? {} : { projectId: info.projectId }),
    });
  }

  /**
   * IDX-1002: the CLI sent the real command after Bypass had already let a placeholder through.
   * Rewrites the audit row. A destructive command (the usual Bypass kinds: sudo, publish, force-push, a delete outside
   * the project) is reported with the existing notice, even when that kind is set to Hold and ask: the call already ran.
   */
  revealCommand(sessionId: string, id: string, tool: string, input: unknown): BypassNotice[] | undefined {
    const e = this.#entries.get(id);
    if (!e || e.ruleId !== 'bash.pending') return undefined;
    const info = this.d.session(sessionId);
    if (!info) return undefined;
    const v = this.bypassVerdict(tool, input, info.cwd);
    const notices = v.notices ?? (v.held && v.category !== undefined && v.key !== undefined
      ? [{ category: v.category, key: v.key, reason: v.reason, ruleId: v.ruleId }] : undefined);
    this.#record({
      ...e, tool, summary: summarizeTool(tool, input), level: notices && notices.length > 0 ? 'serious' : v.level, ruleId: v.ruleId, reason: notices?.[0]?.reason ?? v.reason,
      ...(notices && notices.length > 0 ? { notices } : {}),
    });
    if (notices && notices.length > 0) this.ranInBypass(sessionId, { id, tool, input, notices });
    return notices;
  }

  /** IDX-1002: the card is still open and the command just arrived. The audit row matches the command the person now sees. */
  rejudge(sessionId: string, id: string, tool: string, input: unknown): void {
    const e = this.#entries.get(id);
    if (!e || (e.outcome !== 'asked' && e.outcome !== 'held')) return;
    const info = this.d.session(sessionId);
    if (!info) return;
    const shipHeld = this.#shipHold(sessionId, tool, input);
    const stops = shipHeld === null ? this.#selfKill(tool, input, sessionId) : null;
    const j = shipHeld !== null ? { level: 'serious' as const, ruleId: SHIP_HOLD_RULE, reason: shipHeld }
      : stops !== null ? { level: 'serious' as const, ruleId: SELF_KILL.ruleId, reason: stops } : this.judge(tool, input, info.cwd);
    const next: ApprovalEntry = {
      ...e, tool, summary: summarizeTool(tool, input), level: j.level, ruleId: j.ruleId, reason: j.reason, outcome: j.level === 'serious' ? 'held' : 'asked',
    };
    if (shipHeld !== null) next.shipHold = true; else delete next.shipHold;
    if (stops !== null) next.selfKill = true; else delete next.selfKill;
    this.#record(next);
    if (j.level !== 'safe') this.#dropTimer(id); // the countdown belonged to the previous command
  }

  /** IDX-916: the kinds a request did in Bypass without a card (for its chat line), or undefined. */
  noticesOf(permissionId: string): BypassNotice[] | undefined {
    return this.#entries.get(permissionId)?.notices;
  }

  /**
   * IDX-739 (was IDX-660: everything but a secret was allowed): the chat is in Bypass and its CLI asked (Grok, Gemini and Cursor
   * ask IDX for every call in Bypass; Claude asks only for what its PreToolUse callback held). Everything runs (IDX-916: a risky kind
   * runs and is reported, `ranInBypass`) except a kind the person set to Hold and ask: that waits as a normal card, saying why. A held
   * kind he told Bypass to stop asking for in this project runs. Questions, plans and forms are for the person and are never answered.
   * A CLI's own deny rule never reaches IDX (Grok rejects before asking), so nothing it denies is allowed here.
   */
  bypassAllows(sessionId: string, permission: { id: string; tool: string; input: unknown; isQuestion?: boolean | undefined }): BypassAnswer {
    const info = this.d.session(sessionId);
    if (!info || info.mode !== 'bypass' || permission.isQuestion === true) return false;
    // IDX-916: a plan to approve (Claude ExitPlanMode, Cursor's plan) in a Bypass chat is approved at once and the chat stays in Bypass.
    if (permission.tool === APPROVALS.planTool) {
      this.#record({ id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input), level: 'safe', ruleId: 'plan.bypass', reason: APPROVALS.copy.planApproved, outcome: 'allowed-bypass', ...(info.projectId === undefined ? {} : { projectId: info.projectId }) });
      return 'noted';
    }
    if ((APPROVALS.contentTools as readonly string[]).includes(permission.tool)) return false;
    // IDX-1166: while a fix from failed checks runs, the agent's own push and PR writes wait for the owner, Bypass or not (the Allow on the card still works).
    const shipHeld = this.#shipHold(sessionId, permission.tool, permission.input);
    if (shipHeld !== null) {
      this.#record({
        id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input), level: 'serious', ruleId: SHIP_HOLD_RULE, reason: shipHeld,
        outcome: 'held', shipHold: true, ...(info.projectId === undefined ? {} : { projectId: info.projectId }),
      });
      return false;
    }
    // IDX-1726: a kill that would hit IDX itself is NOT held here (IDX-1719 held it): it runs, the person is warned, and the audit row says so.
    let selfWarn: { kind: string; reason: string; pid?: number | undefined } | null = null;
    try { selfWarn = this.d.selfKillWarn?.(permission.tool, permission.input) ?? null; } catch { selfWarn = { kind: 'unreadable', reason: SELF_KILL.copy.unreadable }; }
    const definite = selfWarn !== null && selfWarn.kind !== 'unreadable';
    const selfNotice: BypassNotice | null = definite ? { category: 'system', key: SELF_KILL.ruleId, reason: selfWarn!.reason, ruleId: SELF_KILL.ruleId } : null;
    const selfMark = selfWarn === null ? {} : { selfKillWarned: { warned: definite, ...(definite ? { hits: selfWarn.reason } : {}), ...(selfWarn.pid === undefined ? {} : { pid: selfWarn.pid }) } };
    let v = this.bypassVerdict(permission.tool, permission.input, info.cwd);
    // Every held step of the line must be one the person said to stop asking about; the card is about the first that is not.
    const remembered = (info.projectId === undefined ? undefined : this.d.settings.get().approvalBypassAllowed?.[info.projectId]) ?? [];
    const unlearned = v.held ? this.heldSteps(permission.tool, permission.input, info.cwd).find((h) => h.key === undefined || !remembered.includes(h.key)) : undefined;
    if (unlearned !== undefined) v = unlearned;
    const entry = {
      id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input), level: v.level, ruleId: v.ruleId, reason: v.reason,
      ...(info.projectId === undefined ? {} : { projectId: info.projectId }),
    };
    if (v.held) {
      // IDX-891: a key is in this list only because the person chose "Always allow" on its card (any kind) or accepted the learn offer (learnable
      // kinds), so the list alone decides; a kind that is never OFFERED for learning still sticks once he explicitly chose Always for that exact key.
      if (unlearned !== undefined || v.key === undefined || !remembered.includes(v.key)) {
        this.#record({ ...entry, outcome: 'held', bypassKey: v.key, learnable: v.learnable });
        return false;
      }
      this.#record({ ...entry, outcome: 'allowed-bypass', bypassKey: v.key, reason: BYPASS_HELD.copy.learnedReason });
      return 'noted';
    }
    // IDX-1729: one command, one notice: the held-list kill notice folds into the self-kill one; the row names both.
    const { shown: notices, folded } = foldSelfKillNotices(selfNotice, v.notices ?? []);
    if (notices.length > 0) {
      this.#record({ ...entry, level: 'serious', ...(selfNotice ? { ruleId: selfNotice.ruleId, reason: selfNotice.reason } : {}), ...(folded.length > 0 && 'selfKillWarned' in selfMark ? { selfKillWarned: { ...selfMark.selfKillWarned, alsoMatched: folded } } : selfMark), outcome: 'allowed-bypass', notices });
      this.ranInBypass(sessionId, { id: permission.id, tool: permission.tool, input: permission.input, notices });
      return 'noted';
    }
    // IDX-1002: the command is not in the request yet. Bypass still runs it (it does not ask) and the chat says so. The later command replaces this row.
    if (v.pendingCommand) {
      this.#record({ ...entry, ruleId: 'bash.pending', level: 'caution', outcome: 'allowed-bypass' });
      return 'noted';
    }
    // Routine commands (a safe or merely cautious one, e.g. `python3 -c`) run with no row in the chat; the log keeps them. Only the risky kinds above speak.
    // IDX-1726: a kill IDX could not evaluate runs with no notice; the log keeps a quiet row for it.
    this.#record({ ...entry, ...(selfWarn !== null ? { ruleId: SELF_KILL.ruleId, reason: SELF_KILL.copy.unreadable, ...selfMark } : {}), outcome: 'allowed-bypass' });
    return 'quiet';
  }

  /** IDX-739: why a waiting request was held in Bypass (for the card), or undefined. Survives a host restart (the log is kept). */
  heldOf(permissionId: string): { reason: string; label: string; key: string } | undefined {
    const e = this.#entries.get(permissionId);
    if (e?.shipHold === true && e.outcome === 'held') return { reason: e.reason, label: REVIEW.copy.chip.letAgentPush, key: SHIP_HOLD_RULE };
    if (e?.selfKill === true && e.outcome === 'held') return { reason: e.reason, label: SELF_KILL.label, key: SELF_KILL.ruleId };
    if (!e || e.bypassKey === undefined || e.outcome !== 'held') return undefined;
    return { reason: e.reason, label: heldKeyLabel(e.bypassKey), key: e.bypassKey };
  }

  /** IDX-739: the person's answer to the offer. Yes = this kind runs in Bypass in that project from now on. */
  answerOffer(projectId: string, key: string, accept: boolean): void {
    if (!this.d.settings.set) return;
    const s = this.d.settings.get();
    const offered = add(s.approvalBypassOffered ?? {}, projectId, key);
    // Called as a method: SettingsService.set reads `this`.
    this.d.settings.set({ approvalBypassOffered: offered, ...(accept ? { approvalBypassAllowed: add(s.approvalBypassAllowed ?? {}, projectId, key) } : {}) });
  }

  /** ticket 1956: may an "Always allow" answer this one? Not in Bypass (what reaches a card there is held), not held, not high risk. */
  mayRepeat(sessionId: string, tool: string, input: unknown): boolean {
    const info = this.d.session(sessionId);
    if (!info || info.mode === 'bypass') return false;
    if (this.#shipHold(sessionId, tool, input) !== null || this.#selfKill(tool, input, sessionId) !== null) return false;
    return this.judge(tool, input, info.cwd).level !== 'serious';
  }

  plan(sessionId: string, permission: { id: string; tool: string; input: unknown; autoModeUnchecked?: boolean | undefined }): { autoAllowAt?: number } {
    const info = this.d.session(sessionId);
    if (!info || info.mode === 'bypass') return {};
    const shipHeld = this.#shipHold(sessionId, permission.tool, permission.input);
    const stops = shipHeld === null ? this.#selfKill(permission.tool, permission.input, sessionId) : null;
    const j = shipHeld !== null ? { level: 'serious' as const, ruleId: SHIP_HOLD_RULE, reason: shipHeld }
      : stops !== null ? { level: 'serious' as const, ruleId: SELF_KILL.ruleId, reason: stops } : this.judge(permission.tool, permission.input, info.cwd);
    const entry: ApprovalEntry = {
      id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input),
      level: j.level, ruleId: j.ruleId, reason: j.reason, outcome: j.level === 'serious' ? 'held' : 'asked', ...(shipHeld !== null ? { shipHold: true } : {}), ...(stops !== null ? { selfKill: true } : {}),
    };
    this.#record(entry);
    const s = this.d.settings.get();
    const timeoutSec = s.approvalTimeoutSec ?? APPROVALS.timeout.defaultSec;
    // IDX-1183 (R3-04): nothing is answered for the person unless they chose it. "If I don't answer" is the only rule here and it does what it
    // says: Never = never, N s = after N s, whether or not anyone is looking. (Was: a safe request in a chat nobody had in focus, the Inbox
    // included, was allowed at once, whatever this setting said.)
    // IDX-1736: Auto mode's own check did not run for this call; the SDK lets it through only because a person answers, so no countdown.
    if (timeoutSec === APPROVALS.timeout.never || j.level === 'serious' || permission.autoModeUnchecked === true) { this.#dropTimer(permission.id); return {}; }
    if (j.level === 'safe') {
      this.#timer(permission.id, timeoutSec * APPROVALS.secondMs, () => this.#fire(sessionId, permission.id, timeoutSec));
      return { autoAllowAt: this.d.now() + timeoutSec * APPROVALS.secondMs };
    }
    if (s.approvalCautionWhenAway ?? APPROVALS.cautionWhenAway) this.#timer(permission.id, timeoutSec * APPROVALS.secondMs, () => this.#cautionDue(sessionId, permission.id, timeoutSec));
    else this.#dropTimer(permission.id); // a safe countdown must not allow this cautious command
    return {};
  }

  readonly #fromPhone = new Map<string, string>();
  /** IDX-1757: requests answered from the sidebar's action line (the approvals log says "from sidebar"). */
  readonly #fromSidebar = new Set<string>();

  answeredFromSidebar(permissionId: string): void {
    this.#fromSidebar.add(permissionId);
    if (this.#fromSidebar.size > APPROVALS.logMax * 2) this.#fromSidebar.delete(this.#fromSidebar.values().next().value!);
  }

  /** IDX-624: a paired phone is answering this request (called just before the answer reaches the chat). */
  answeredFromPhone(permissionId: string, decision: string): void {
    this.#fromPhone.set(permissionId, decision);
    if (this.#fromPhone.size > APPROVALS.logMax * 2) this.#fromPhone.delete(this.#fromPhone.keys().next().value!);
  }

  /** The request was answered (by the user or the judge). IDX-739: returns the one-time "stop asking here?" offer when it is due. */
  resolved(permissionId: string, resolution: string): BypassOffer | undefined {
    const phone = this.#fromPhone.get(permissionId);
    this.#fromPhone.delete(permissionId);
    const sidebar = this.#fromSidebar.delete(permissionId);
    const t = this.#timers.get(permissionId);
    if (t !== undefined) { this.#t.clear(t); this.#timers.delete(permissionId); }
    const at = this.#awayTimers.get(permissionId);
    if (at !== undefined) { this.#t.clear(at); this.#awayTimers.delete(permissionId); }
    const e = this.#entries.get(permissionId);
    if (e && (e.outcome === 'asked' || e.outcome === 'held') && resolution !== 'cancelled') {
      this.#record({ ...e, outcome: resolution === 'deny' ? 'you-denied' : 'you-allowed', ...(phone !== undefined ? { via: 'phone' as const } : sidebar ? { via: 'sidebar' as const } : {}), ...(resolution === 'always' ? { always: true } : {}) });
      // IDX-891: "Always allow" on a card Bypass held means this held key, in this project, from now on (the CLI's own rule never reached
      // the hook that holds it, so the same key used to come back every time).
      if (resolution === 'always' && this.#rememberAlways(e)) return undefined;
      if (resolution !== 'deny') return this.#offerFor(e);
    }
    return undefined;
  }

  /** IDX-891: stores the held key of an "Always allow" answer for its project; false when the entry has no key or no project (nothing to remember). */
  #rememberAlways(e: ApprovalEntry): boolean {
    const { bypassKey: key, projectId } = e;
    if (key === undefined || projectId === undefined || !this.d.settings.set) return false;
    const s = this.d.settings.get();
    this.d.settings.set({ approvalBypassAllowed: add(s.approvalBypassAllowed ?? {}, projectId, key), approvalBypassOffered: add(s.approvalBypassOffered ?? {}, projectId, key) });
    return true;
  }

  /** IDX-739: after `BYPASS_HELD.learnAfter` Allows of one learnable held kind in one project, offer once (never again after). */
  #offerFor(e: ApprovalEntry): BypassOffer | undefined {
    const { bypassKey: key, projectId } = e;
    if (key === undefined || projectId === undefined || e.learnable !== true || !this.d.settings.set) return undefined;
    const s = this.d.settings.get();
    if ((s.approvalBypassOffered?.[projectId] ?? []).includes(key) || (s.approvalBypassAllowed?.[projectId] ?? []).includes(key)) return undefined;
    const allows = [...this.#entries.values()].filter((x) => x.projectId === projectId && x.bypassKey === key && x.outcome === 'you-allowed').length;
    if (allows < BYPASS_HELD.learnAfter) return undefined;
    this.d.settings.set({ approvalBypassOffered: add(s.approvalBypassOffered ?? {}, projectId, key) });
    return { projectId, key, label: heldKeyLabel(key) };
  }

  #dropTimer(id: string): void {
    const t = this.#timers.get(id);
    if (t !== undefined) { this.#t.clear(t); this.#timers.delete(id); }
  }

  #timer(id: string, ms: number, fn: () => void): void {
    this.#dropTimer(id);
    this.#timers.set(id, this.#t.set(fn, ms));
  }

  #cautionDue(sessionId: string, id: string, timeoutSec: number): void {
    const s = this.d.settings.get();
    if (!(s.approvalCautionWhenAway ?? APPROVALS.cautionWhenAway)) return;
    // The words on screen: only when no window of the app is in focus. An idle Mac with the card in front is not that.
    if (!this.#appFocused()) { this.#fire(sessionId, id, timeoutSec); return; }
    this.#timer(id, APPROVALS.cautionRecheckMs, () => this.#cautionDue(sessionId, id, timeoutSec));
  }

  #fire(sessionId: string, id: string, timeoutSec: number): void {
    this.#timers.delete(id);
    const e = this.#entries.get(id);
    if (!e || (e.outcome !== 'asked')) return;
    this.#record({ ...e, outcome: 'allowed-timeout' });
    this.d.allow(sessionId, id, APPROVAL_CARD.copy.rule.timeout(timeoutSec)).catch(() => { /* answered meanwhile */ });
  }

  #record(entry: ApprovalEntry): void {
    const e = hideSecretsIn(entry); // ticket 1909: memory, the host log and approvals.jsonl
    this.#entries.set(e.id, e);
    if (this.#entries.size > APPROVALS.logMax * 2) {
      // A card still waiting is never dropped: its countdown, its "held" reason and "Always allow" all read this entry.
      const answered = [...this.#entries].filter(([, x]) => x.outcome !== 'asked' && x.outcome !== 'held');
      for (const [k] of answered.slice(0, this.#entries.size - APPROVALS.logMax)) this.#entries.delete(k);
    }
    this.d.log(`approval ${e.level}/${e.ruleId} ${e.outcome}: ${e.summary.slice(0, APPROVALS.logLineChars)}`);
    if (this.d.file) {
      try { mkdirSync(dirname(this.d.file), { recursive: true }); appendFileSync(this.d.file, JSON.stringify(e) + '\n', { mode: DATA_PERMISSIONS.fileMode }); } catch { /* the log is a convenience */ }
    }
  }

  #load(): void {
    const f = this.d.file;
    if (!f || !existsSync(f)) return;
    try {
      const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
      for (const l of lines.slice(-APPROVALS.logMax * 3)) { try { const e = JSON.parse(l) as ApprovalEntry; if (e.id) this.#entries.set(e.id, e); } catch { /* skip */ } }
      if (lines.length > APPROVALS.logMax * 5) writeFileSync(f, this.entries().reverse().map((e) => JSON.stringify(e)).join('\n') + '\n', { mode: DATA_PERMISSIONS.fileMode });
    } catch { /* unreadable log: start empty */ }
    // A request that was waiting when the host stopped is not waiting any more.
    for (const [k, e] of this.#entries) if (e.outcome === 'asked' || e.outcome === 'held') this.#entries.set(k, { ...e, outcome: e.level === 'serious' ? 'held' : 'asked' });
  }

  /**
   * Ticket 1909, only from the person's own button: how many lines written before now hold a password, in `approvals.jsonl` and in memory.
   * `write` hides them: the file is replaced whole (a copy beside it, then a rename); a line that does not parse stays as it is.
   */
  hideStored(write: boolean): number {
    if (write) for (const [k, e] of this.#entries) this.#entries.set(k, hideSecretsIn(e));
    const f = this.d.file;
    if (!f || !existsSync(f)) return 0;
    let n = 0;
    const next = readFileSync(f, 'utf8').split('\n').map((line) => {
      if (line === '') return line;
      try {
        const e = JSON.parse(line) as ApprovalEntry;
        const h = hideSecretsIn(e);
        if (h === e) return line;
        n += 1;
        return JSON.stringify(h);
      } catch { return line; }
    });
    if (write && n > 0) {
      writeFileSync(`${f}.tmp`, next.join('\n'), { mode: DATA_PERMISSIONS.fileMode });
      renameSync(`${f}.tmp`, f);
    }
    return n;
  }

  /** IDX-739: drops a learned kind (key undefined = every kind of the project; projectId undefined = everything). */
  static withoutLearned(current: Readonly<Record<string, readonly string[]>>, projectId?: string, key?: string): Record<string, string[]> {
    if (projectId === undefined) return {};
    const out: Record<string, string[]> = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, [...v]]));
    if (key === undefined) delete out[projectId];
    else { out[projectId] = (out[projectId] ?? []).filter((k) => k !== key); if (out[projectId]!.length === 0) delete out[projectId]; }
    return out;
  }

  /** "Always ask for this kind": adds or removes a rule id in the settings. */
  static toggleAlwaysAsk(current: readonly string[], ruleId: string, on: boolean): string[] {
    const set = new Set(current);
    if (on) set.add(ruleId); else set.delete(ruleId);
    return [...set];
  }
}

/** One more key for a project, newest kept when the list is full. */
function add(map: Readonly<Record<string, readonly string[]>>, projectId: string, key: string): Record<string, string[]> {
  const list = [...(map[projectId] ?? []).filter((k) => k !== key), key].slice(-BYPASS_HELD.maxKeysPerProject);
  return { ...Object.fromEntries(Object.entries(map).map(([k, v]) => [k, [...v]])), [projectId]: list };
}
