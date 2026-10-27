import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { APPROVALS, DATA_PERMISSIONS, type ApprovalLevel } from '@idx/protocol/config';
import { type Judgement, judgeTool, summarizeTool } from '@idx/protocol/approvals';
import type { HostSettings, PermissionRisk } from '@idx/protocol/schemas';

/** ticket 179: what happened to one request. `asked` = waiting for the user (a card is showing). */
export type ApprovalOutcome = 'asked' | 'held' | 'allowed-away' | 'allowed-timeout' | 'allowed-bypass' | 'you-allowed' | 'you-denied';
export interface ApprovalEntry {
  id: string; ts: number; sessionId: string; tool: string; summary: string;
  level: ApprovalLevel; ruleId: string; reason: string; outcome: ApprovalOutcome;
}

export interface ApprovalDeps {
  now(): number;
  log(message: string): void;
  settings: { get(): HostSettings };
  home: string;
  /** Where the decisions are kept (`approvals.jsonl`); null = memory only. */
  file: string | null;
  /** The chat's folder and permission mode; undefined = unknown chat (no judging). */
  session(sessionId: string): { cwd: string; mode: string } | undefined;
  /** Real path of an absolute path (symlinks followed). */
  resolvePath?: ((p: string) => string) | undefined;
  /** Allow once; rejects when the request was already answered. */
  allow(sessionId: string, permissionId: string): Promise<unknown>;
  timers?: { set(fn: () => void, ms: number): unknown; clear(t: unknown): void } | undefined;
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
  readonly #t: NonNullable<ApprovalDeps['timers']>;

  constructor(private readonly d: ApprovalDeps) {
    this.#t = d.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
    this.#load();
  }

  setFocus(windowId: string, focused: boolean, sessionId: string | null): void { this.#focus.set(windowId, { focused, sessionId }); }
  #appFocused(): boolean { return [...this.#focus.values()].some((f) => f.focused); }
  #chatFocused(sessionId: string): boolean { return [...this.#focus.values()].some((f) => f.focused && f.sessionId === sessionId); }

  entries(): ApprovalEntry[] { return [...this.#entries.values()].sort((a, b) => b.ts - a.ts).slice(0, APPROVALS.logMax); }

  judge(tool: string, input: unknown, cwd: string): Judgement {
    const j = judgeTool(tool, input, { cwd, home: this.d.home, resolvePath: this.d.resolvePath });
    return (this.d.settings.get().approvalAlwaysAsk ?? []).includes(j.ruleId)
      ? { level: 'serious', ruleId: j.ruleId, reason: 'You asked to always be asked for this kind' } : j;
  }

  /** IDX-585: the verdict shown on the card, the rail and the sidebar row. Questions, plans and forms are for the person, not "risky", so they carry none. */
  riskOf(sessionId: string, permission: { tool: string; input: unknown; isQuestion?: boolean | undefined; elicitation?: unknown }): PermissionRisk | undefined {
    if (permission.elicitation !== undefined || permission.isQuestion === true || (APPROVALS.contentTools as readonly string[]).includes(permission.tool)) return undefined;
    const info = this.d.session(sessionId);
    if (!info) return undefined;
    const j = this.judge(permission.tool, permission.input, info.cwd);
    return { level: j.level, reason: j.reason, ruleId: j.ruleId };
  }

  /** Called as a request arrives, before the card is sent. Returns when the judge will allow it (for the countdown). */
  /**
   * IDX-660: the chat is in Bypass (the person said yes to everything) but its CLI asked anyway. Grok does this in always-approve
   * whenever its own rule check cannot read a shell command ($VARS, loops, $( ), inline scripts: a "fail-closed" ask in grok-build
   * gate_preflight.rs). Returns true when IDX should answer Allow once itself, with no card. Questions, plans and forms are for the
   * person and are never answered. A CLI's own deny rule never reaches IDX (Grok rejects before YOLO), so nothing it denies is allowed here.
   */
  bypassAllows(sessionId: string, permission: { id: string; tool: string; input: unknown; isQuestion?: boolean | undefined }): boolean {
    const info = this.d.session(sessionId);
    if (!info || info.mode !== 'bypass' || permission.isQuestion === true || (APPROVALS.contentTools as readonly string[]).includes(permission.tool)) return false;
    const j = this.judge(permission.tool, permission.input, info.cwd);
    const entry = { id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input), level: j.level, ruleId: j.ruleId, reason: j.reason };
    // The one exception (a setting, default on): a command that sends a secret file off this Mac still waits for the person.
    if (j.ruleId === 'secret.send' && (this.d.settings.get().approvalBypassAskSecrets ?? APPROVALS.bypassAskSecrets)) {
      this.#record({ ...entry, outcome: 'held' });
      return false;
    }
    this.#record({ ...entry, outcome: 'allowed-bypass' });
    return true;
  }

  plan(sessionId: string, permission: { id: string; tool: string; input: unknown }): { autoAllowAt?: number } {
    const info = this.d.session(sessionId);
    if (!info || info.mode === 'bypass') return {};
    const j = this.judge(permission.tool, permission.input, info.cwd);
    const entry: ApprovalEntry = {
      id: permission.id, ts: this.d.now(), sessionId, tool: permission.tool, summary: summarizeTool(permission.tool, permission.input),
      level: j.level, ruleId: j.ruleId, reason: j.reason, outcome: j.level === 'serious' ? 'held' : 'asked',
    };
    this.#record(entry);
    const s = this.d.settings.get();
    const timeoutSec = s.approvalTimeoutSec ?? APPROVALS.timeout.defaultSec;
    if (j.level === 'safe' && !this.#chatFocused(sessionId)) {
      this.#timer(permission.id, 0, () => this.#fire(sessionId, permission.id, 'allowed-away'));
      return {};
    }
    if (timeoutSec === APPROVALS.timeout.never || j.level === 'serious') return {};
    if (j.level === 'safe') {
      this.#timer(permission.id, timeoutSec * APPROVALS.secondMs, () => this.#fire(sessionId, permission.id, 'allowed-timeout'));
      return { autoAllowAt: this.d.now() + timeoutSec * APPROVALS.secondMs };
    }
    if (s.approvalCautionWhenAway ?? APPROVALS.cautionWhenAway) this.#timer(permission.id, timeoutSec * APPROVALS.secondMs, () => this.#cautionDue(sessionId, permission.id, timeoutSec));
    return {};
  }

  readonly #fromPhone = new Map<string, string>();

  /** IDX-624: a paired phone is answering this request (called just before the answer reaches the chat). */
  answeredFromPhone(permissionId: string, decision: string): void {
    this.#fromPhone.set(permissionId, decision);
    if (this.#fromPhone.size > APPROVALS.logMax * 2) this.#fromPhone.delete(this.#fromPhone.keys().next().value!);
  }

  /** The request was answered (by the user or the judge). */
  resolved(permissionId: string, resolution: string): void {
    const phone = this.#fromPhone.get(permissionId);
    this.#fromPhone.delete(permissionId);
    const t = this.#timers.get(permissionId);
    if (t !== undefined) { this.#t.clear(t); this.#timers.delete(permissionId); }
    const e = this.#entries.get(permissionId);
    if (e && (e.outcome === 'asked' || e.outcome === 'held') && resolution !== 'cancelled') {
      this.#record({ ...e, outcome: resolution === 'deny' ? 'you-denied' : 'you-allowed', ...(phone !== undefined ? { via: 'phone' as const } : {}), ...(resolution === 'always' ? { always: true } : {}) });
    }
  }

  #timer(id: string, ms: number, fn: () => void): void {
    const old = this.#timers.get(id);
    if (old !== undefined) this.#t.clear(old);
    this.#timers.set(id, this.#t.set(fn, ms));
  }

  #cautionDue(sessionId: string, id: string, timeoutSec: number): void {
    const s = this.d.settings.get();
    if (!(s.approvalCautionWhenAway ?? APPROVALS.cautionWhenAway)) return;
    if (!this.#appFocused()) { this.#fire(sessionId, id, 'allowed-timeout'); return; }
    this.#timer(id, APPROVALS.cautionRecheckMs, () => this.#cautionDue(sessionId, id, timeoutSec));
  }

  #fire(sessionId: string, id: string, outcome: 'allowed-away' | 'allowed-timeout'): void {
    this.#timers.delete(id);
    const e = this.#entries.get(id);
    if (!e || (e.outcome !== 'asked')) return;
    this.#record({ ...e, outcome });
    this.d.allow(sessionId, id).catch(() => { /* answered meanwhile */ });
  }

  #record(e: ApprovalEntry): void {
    this.#entries.set(e.id, e);
    if (this.#entries.size > APPROVALS.logMax * 2) {
      for (const k of [...this.#entries.keys()].slice(0, this.#entries.size - APPROVALS.logMax)) this.#entries.delete(k);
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

  /** "Always ask for this kind": adds or removes a rule id in the settings. */
  static toggleAlwaysAsk(current: readonly string[], ruleId: string, on: boolean): string[] {
    const set = new Set(current);
    if (on) set.add(ruleId); else set.delete(ruleId);
    return [...set];
  }
}
