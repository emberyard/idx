import { readFileSync } from 'node:fs';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { redact } from '@idx/protocol/observability';
import { BYPASS_HELD, type HeldCategory } from '@idx/protocol/config-bypass';
import { emailSender, type EmailPurpose } from '@idx/protocol/config-email';
import { renderBypassActivity, renderRiskAlert, splitByTier, type BypassAction, type EmailChat, type RenderedEmail } from '@idx/protocol/email';
import type { BypassNoticeLogEntry, HostSettings } from '@idx/protocol/schemas';
import type { BypassRan } from './approval-service.js';
import { accepted } from '../phone/web-push.js';

const N = BYPASS_HELD.notice;
const C = BYPASS_HELD.copy;

/** An email as handed to the transport (Resend's JSON body). */
export interface NoticeEmail { from: string; to: string[]; subject: string; html: string; text: string; headers?: Record<string, string> | undefined }
/** Sends one email; resolves to the HTTP status (0 = not sent). Tests pass a fake: no real email ever leaves a test. */
export type EmailTransport = (key: string, mail: NoticeEmail) => Promise<number>;

export interface BypassNotifierDeps {
  now(): number;
  log(message: string): void;
  settings: { get(): HostSettings };
  /** The project and chat names of a chat (null = gone). */
  describe(sessionId: string): { project: string; chat: string } | null;
  /** IDX-933: what the chat is doing as the email goes out (state, the CLI's name, the agent's last words). Absent = not said. */
  context?: ((sessionId: string) => { status?: string | undefined; cli?: string | undefined; said?: string | undefined } | null) | undefined;
  /** The home folder (shown as ~ in emails). */
  home?: string | undefined;
  /** One phone alert for a chat; `line` names the kinds only (an alert never carries commands or paths). True = a phone wants it. */
  phone?: ((sessionId: string, line: string) => boolean) | undefined;
  /** The phone web app's address (`https://<mac>.ts.net`), or null when there is none: the email's Open links go there. */
  openBase?: (() => Promise<string | null>) | undefined;
  /** The host's environment (RESEND_API_KEY). */
  env: Readonly<Record<string, string | undefined>>;
  readFile?: ((path: string) => string) | undefined;
  transport?: EmailTransport | undefined;
  timers?: { set(fn: () => void, ms: number): unknown; clear(t: unknown): void } | undefined;
}

/** Resend over HTTPS: the same provider and endpoint the earlier app used. */
export const resendTransport: EmailTransport = async (key, mail) => {
  const res = await fetch(N.resendUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(mail),
    signal: AbortSignal.timeout(N.sendTimeoutMs),
  });
  return res.status;
};

const cut = (t: string): string => (t.length > N.commandChars ? `${t.slice(0, N.commandChars - 1)}…` : t);
const lineOf = (ns: readonly { line?: string | undefined }[]): { line?: string } => { const l = ns.find((n) => n.line !== undefined)?.line; return l === undefined ? {} : { line: l }; };
const labelOf = (c: string): string => BYPASS_HELD.categories[c as HeldCategory]?.label ?? c;
const kindsOf = (items: readonly BypassRan[]): string[] => [...new Set(items.flatMap((r) => r.notices.map((n) => labelOf(n.category))))];

/**
 * IDX-916: tells the person what Bypass ran without asking. Every notice is kept for Settings ▸ Diagnostics ▸ What Bypass did.
 * Notices are batched (`BYPASS_HELD.notice.batchMs`): one phone alert per chat per batch, naming the kinds. IDX-933: email by how loud it
 * is: urgent kinds (secret, force-push to main, spend, deletes outside or in another service, publish) get their own alert email at the
 * end of the batch; the rest go in one Activity email at most every `emailGapMs`. Both come from the shared email system
 * (`@idx/protocol/email`): the whole command, the agent's reason, what it touched, cost, how to undo, the chat now, Open the chat.
 * Email goes out only when the person gave an address and a Resend key is found. Nothing here ever blocks or asks.
 */
export class BypassNotifier {
  readonly #log: BypassNoticeLogEntry[] = [];
  #batch: BypassRan[] = [];
  #mail: BypassRan[] = [];
  #batchTimer: unknown = undefined;
  #mailTimer: unknown = undefined;
  #lastMail = -Infinity;
  readonly #t: NonNullable<BypassNotifierDeps['timers']>;
  readonly #inflight = new Set<Promise<unknown>>();

  constructor(private readonly d: BypassNotifierDeps) {
    this.#t = d.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
  }

  /** A request ran in Bypass with something risky in it. The same id twice is one notice (a duplicate callback must not email twice). */
  add(r: BypassRan): void {
    if (this.#log.some((e) => e.id === r.id)) return;
    const names = this.d.describe(r.sessionId);
    this.#log.unshift({
      id: r.id, ts: r.ts, sessionId: r.sessionId, project: names?.project ?? '', chat: names?.chat ?? '', tool: r.tool, command: cut(r.command),
      kinds: [...new Set(r.notices.map((n) => n.category))], reasons: r.notices.map((n) => n.reason), told: [], ...lineOf(r.notices),
    });
    this.#log.length = Math.min(this.#log.length, N.logMax);
    this.#batch.push(r);
    if (this.#batchTimer === undefined) this.#batchTimer = this.#t.set(() => this.flush(), N.batchMs);
  }

  /** Settings ▸ Diagnostics ▸ What Bypass did (newest first). */
  entries(): BypassNoticeLogEntry[] { return this.#log.map((e) => ({ ...e, told: [...e.told] })); }

  /** Tests: every email in flight has finished. */
  async idle(): Promise<void> { while (this.#inflight.size > 0) await Promise.allSettled([...this.#inflight]); }

  /** Sends what the batch holds: a phone alert per chat now, the email now or when the gap allows. */
  flush(): void {
    if (this.#batchTimer !== undefined) { this.#t.clear(this.#batchTimer); this.#batchTimer = undefined; }
    const batch = this.#batch;
    this.#batch = [];
    if (batch.length === 0) return;
    const bySession = new Map<string, BypassRan[]>();
    for (const r of batch) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
    for (const [sessionId, items] of bySession) {
      if (!this.d.phone) break;
      try { if (this.d.phone(sessionId, C.phoneLine(kindsOf(items).join(', ')))) this.#told(items, 'phone'); } catch (err) { this.d.log(`bypass phone alert failed: ${String(err)}`); }
    }
    if (!this.#address()) return;
    // IDX-933: what cannot be taken back, is public or costs money gets its own email now; the rest waits for the Activity email.
    const { urgent, notable } = splitByTier(batch.map((r) => ({ ...r, kinds: r.notices.map((x) => x.category) })));
    if (urgent.length > 0) this.#sendMail(urgent, 'alert');
    if (notable.length > 0) { this.#mail.push(...notable); this.#scheduleMail(); }
  }

  #address(): string { return (this.d.settings.get().bypassNoticeEmail ?? '').trim(); }

  #scheduleMail(): void {
    if (this.#mailTimer !== undefined) return;
    const wait = Math.max(0, this.#lastMail + N.emailGapMs - this.d.now());
    if (wait === 0) { this.#flushActivity(); return; }
    this.#mailTimer = this.#t.set(() => { this.#mailTimer = undefined; this.#flushActivity(); }, wait);
  }

  #key(): string {
    const file = (this.d.settings.get().bypassNoticeKeyFile ?? '').trim();
    if (file !== '') {
      try {
        const line = (this.d.readFile ?? ((p: string) => readFileSync(p, 'utf8')))(file).split('\n').find((l) => l.trim().startsWith(`${N.keyEnv}=`));
        const v = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '') ?? '';
        if (v !== '') return v;
      } catch { /* unreadable: fall back to the environment */ }
    }
    return (this.d.env[N.keyEnv] ?? '').trim();
  }

  #flushActivity(): void {
    const items = this.#mail;
    this.#mail = [];
    if (items.length === 0) return;
    this.#lastMail = this.d.now();
    this.#sendMail(items, 'activity');
  }

  #sendMail(items: readonly BypassRan[], kind: 'alert' | 'activity'): void {
    const to = this.#address();
    if (items.length === 0 || to === '') return;
    const key = this.#key();
    if (key === '') { this.d.log('bypass email skipped: no Resend key (RESEND_API_KEY or the key file in Settings)'); return; }
    const run = (async () => {
      try {
        let base: string | null = null;
        try { base = (await this.d.openBase?.()) ?? null; } catch { /* no link: the email still goes */ }
        const mail = this.compose(to, items, base, kind);
        const status = await (this.d.transport ?? resendTransport)(key, mail);
        if (accepted(status)) this.#told(items, 'email');
        else this.d.log(`bypass email refused (status ${status})`);
      } catch (err) { this.d.log(`bypass email failed: ${String((err as Error).message ?? err)}`); }
    })();
    this.#inflight.add(run);
    void run.finally(() => this.#inflight.delete(run));
  }

  /** IDX-957: a chat as the email system reads it (names, CLI, state now, the agent's last words, the Open link). */
  emailChat(sessionId: string, base: string | null): EmailChat {
    const said = this.d.settings.get().emailIncludeSaid ?? true;
    const names = this.d.describe(sessionId);
    let ctx: ReturnType<NonNullable<BypassNotifierDeps['context']>> = null;
    try { ctx = this.d.context?.(sessionId) ?? null; } catch { ctx = null; }
    return {
      sessionId, project: names?.project ?? '', chat: names?.chat ?? sessionId, cli: ctx?.cli,
      url: base ? `${base}${PHONE_REMOTE.push.chatUrl(sessionId)}` : null,
      status: names ? ctx?.status : 'gone', said: said && ctx?.said !== undefined ? redact(ctx.said, { home: this.d.home }) : undefined,
    };
  }

  /** IDX-957: the phone web app's address for Open links (null = none). */
  async linkBase(): Promise<string | null> {
    try { return (await this.d.openBase?.()) ?? null; } catch { return null; }
  }

  /** IDX-957: an address and a key are both there, so an email would leave. Event emails check this before they count against a cap. */
  canSend(): boolean { return this.#address() !== '' && this.#key() !== ''; }

  /** IDX-957: sends an email the shared kit rendered (chat result, usage limit, release). True = the service accepted it. Never throws. */
  async deliver(m: RenderedEmail, kind: string): Promise<boolean> {
    const to = this.#address();
    const key = this.#key();
    if (to === '' || key === '') return false;
    const run = (async () => {
      try {
        const status = await (this.d.transport ?? resendTransport)(key, { from: this.sender(m.purpose), to: [to], subject: m.subject, html: m.html, text: m.text, headers: { 'X-IDX-Email': kind, 'X-IDX-Tier': m.tier } });
        if (accepted(status)) return true;
        this.d.log(`${kind} email refused (status ${status})`);
      } catch (err) { this.d.log(`${kind} email failed: ${String((err as Error).message ?? err)}`); }
      return false;
    })();
    this.#inflight.add(run);
    void run.finally(() => this.#inflight.delete(run));
    return run;
  }

  /** IDX-933: the actions as the email system reads them, with what each chat is doing now. */
  actions(items: readonly BypassRan[], base: string | null): BypassAction[] {
    // Security review 22 Nov, finding 21: the email leaves the Mac (Resend, then the mailbox), so anything that looks like a secret
    // in the command, the agent's reason or the hold reasons is masked first. The local Diagnostics log keeps the original.
    const mask = (t: string): string => redact(t, { home: this.d.home });
    return items.map((r) => ({
      id: r.id, ts: r.ts, tool: r.tool, command: mask(r.command), kinds: r.notices.map((n) => n.category), reasons: r.notices.map((n) => mask(n.reason)), why: r.why === undefined ? undefined : mask(r.why),
      chat: this.emailChat(r.sessionId, base),
    }));
  }

  /** The email for these actions: an alert (urgent kinds) or the Activity email, from the shared template system. */
  compose(to: string, items: readonly BypassRan[], base: string | null = null, kind: 'alert' | 'activity' = 'activity'): NoticeEmail {
    const actions = this.actions(items, base);
    const ctx = { now: this.d.now(), home: this.d.home };
    const m: RenderedEmail = kind === 'alert' ? renderRiskAlert(actions, ctx) : renderBypassActivity(actions, ctx);
    return { from: this.sender(m.purpose), to: [to], subject: m.subject, html: m.html, text: m.text, headers: { 'X-IDX-Email': kind, 'X-IDX-Tier': m.tier } };
  }

  /** The sender for a purpose: the person's own, else `IDX <Purpose> <purpose@domain>`, else Resend's test sender. */
  sender(purpose: EmailPurpose): string {
    const s = this.d.settings.get();
    const legacy = (s.bypassNoticeEmailFrom ?? '').trim();
    return emailSender(purpose, { domain: (s.emailDomain ?? '').trim() || legacy, overrides: s.emailSenders });
  }

  #told(items: readonly BypassRan[], how: 'phone' | 'email'): void {
    const ids = new Set(items.map((r) => r.id));
    for (const e of this.#log) if (ids.has(e.id) && !e.told.includes(how)) e.told.push(how);
  }
}
