import { readFileSync } from 'node:fs';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { BYPASS_HELD, type HeldCategory } from '@idx/protocol/config-bypass';
import type { BypassNoticeLogEntry, HostSettings } from '@idx/protocol/schemas';
import type { BypassRan } from './approval-service.js';
import { accepted } from '../phone/web-push.js';

const N = BYPASS_HELD.notice;
const C = BYPASS_HELD.copy;

/** An email as handed to the transport (Resend's JSON body). */
export interface NoticeEmail { from: string; to: string[]; subject: string; html: string; text: string }
/** Sends one email; resolves to the HTTP status (0 = not sent). Tests pass a fake: no real email ever leaves a test. */
export type EmailTransport = (key: string, mail: NoticeEmail) => Promise<number>;

export interface BypassNotifierDeps {
  now(): number;
  log(message: string): void;
  settings: { get(): HostSettings };
  /** The project and chat names of a chat (null = gone). */
  describe(sessionId: string): { project: string; chat: string } | null;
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

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const cut = (t: string): string => (t.length > N.commandChars ? `${t.slice(0, N.commandChars - 1)}…` : t);
const labelOf = (c: string): string => BYPASS_HELD.categories[c as HeldCategory]?.label ?? c;
const kindsOf = (items: readonly BypassRan[]): string[] => [...new Set(items.flatMap((r) => r.notices.map((n) => labelOf(n.category))))];
const timeOf = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

/**
 * IDX-916: tells the person what Bypass ran without asking. Every notice is kept for Settings ▸ Diagnostics ▸ What Bypass did.
 * Notices are batched (`BYPASS_HELD.notice.batchMs`): one phone alert per chat per batch, naming the kinds; at most one email every
 * `emailGapMs` listing each command, its chat, the reason and how to undo it. Email goes out only when the person gave an address
 * and a Resend key is found (environment or the key file named in Settings). Nothing here ever blocks or asks.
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

  /** A request ran in Bypass with something risky in it. */
  add(r: BypassRan): void {
    const names = this.d.describe(r.sessionId);
    this.#log.unshift({
      id: r.id, ts: r.ts, sessionId: r.sessionId, project: names?.project ?? '', chat: names?.chat ?? '', tool: r.tool, command: cut(r.command),
      kinds: [...new Set(r.notices.map((n) => n.category))], reasons: r.notices.map((n) => n.reason), told: [],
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
    this.#mail.push(...batch);
    this.#scheduleMail();
  }

  #address(): string { return (this.d.settings.get().bypassNoticeEmail ?? '').trim(); }

  #scheduleMail(): void {
    if (this.#mailTimer !== undefined) return;
    const wait = Math.max(0, this.#lastMail + N.emailGapMs - this.d.now());
    if (wait === 0) { this.#sendMail(); return; }
    this.#mailTimer = this.#t.set(() => { this.#mailTimer = undefined; this.#sendMail(); }, wait);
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

  #sendMail(): void {
    const items = this.#mail;
    this.#mail = [];
    const to = this.#address();
    if (items.length === 0 || to === '') return;
    const key = this.#key();
    if (key === '') { this.d.log('bypass email skipped: no Resend key (RESEND_API_KEY or the key file in Settings)'); return; }
    this.#lastMail = this.d.now();
    const run = (async () => {
      try {
        let base: string | null = null;
        try { base = (await this.d.openBase?.()) ?? null; } catch { /* no link: the email still goes */ }
        const mail = this.compose(to, items, base);
        const status = await (this.d.transport ?? resendTransport)(key, mail);
        if (accepted(status)) this.#told(items, 'email');
        else this.d.log(`bypass email refused (status ${status})`);
      } catch (err) { this.d.log(`bypass email failed: ${String((err as Error).message ?? err)}`); }
    })();
    this.#inflight.add(run);
    void run.finally(() => this.#inflight.delete(run));
  }

  /** The email: a light card per command (chat, time, kinds, reason, the command, how to undo, Open), Gmail-safe inline styles. */
  compose(to: string, items: readonly BypassRan[], base: string | null = null): NoticeEmail {
    const s = this.d.settings.get();
    const kinds = kindsOf(items);
    const shown = items.slice(0, N.maxLines);
    const rows = shown.map((r) => {
      const names = this.d.describe(r.sessionId);
      const where = names ? `${names.project} · ${names.chat}` : r.sessionId;
      const undo = [...new Set(r.notices.map((n) => BYPASS_HELD.undo[n.category]).filter((u) => u !== ''))];
      const url = base ? `${base}${PHONE_REMOTE.push.chatUrl(r.sessionId)}` : null;
      return {
        text: `${timeOf(r.ts)}  ${where}\n  ${r.notices.map((n) => labelOf(n.category)).join(', ')}: ${r.notices[0]!.reason}\n  $ ${cut(r.command)}${undo.length > 0 ? `\n  ${C.undoLabel}: ${undo.join(' ')}` : ''}${url ? `\n  ${url}` : ''}`,
        html: `<tr><td style="padding:14px 16px;border-top:1px solid #e3e6ea;">`
          + `<div style="font-size:12px;color:#5b6470;">${esc(timeOf(r.ts))} · ${esc(where)}</div>`
          + `<div style="font-size:15px;font-weight:600;color:#1d2329;margin:4px 0 2px;">${esc(r.notices.map((n) => labelOf(n.category)).join(', '))}</div>`
          + `<div style="font-size:13px;color:#39424c;">${esc(r.notices[0]!.reason)}</div>`
          + `<pre style="margin:8px 0 0;padding:8px 10px;background:#f2f4f6;border-radius:6px;font:12px/1.45 ui-monospace,Menlo,monospace;color:#1d2329;white-space:pre-wrap;word-break:break-all;">${esc(cut(r.command))}</pre>`
          + (undo.length > 0 ? `<div style="font-size:12px;color:#39424c;margin-top:8px;"><b>${esc(C.undoLabel)}:</b> ${esc(undo.join(' '))}</div>` : '')
          + (url ? `<div style="margin-top:8px;"><a href="${esc(url)}" style="font-size:13px;color:#0b5cad;">${esc(C.emailOpen)}</a></div>` : '')
          + `</td></tr>`,
      };
    });
    const more = items.length - shown.length;
    const html = `<!doctype html><html><body style="margin:0;padding:16px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e3e6ea;border-top:4px solid #c2410c;border-radius:8px;">`
      + `<tr><td style="padding:16px;"><div style="font-size:17px;font-weight:600;color:#1d2329;">${esc(C.emailSubject(items.length, kinds.join(', ')))}</div>`
      + `<div style="font-size:13px;color:#5b6470;margin-top:4px;">${esc(C.emailIntro)}</div></td></tr>`
      + rows.map((r) => r.html).join('')
      + (more > 0 ? `<tr><td style="padding:12px 16px;border-top:1px solid #e3e6ea;font-size:13px;color:#5b6470;">${esc(C.emailMore(more))}</td></tr>` : '')
      + `<tr><td style="padding:12px 16px;border-top:1px solid #e3e6ea;font-size:11px;color:#6b7480;">${esc(C.emailFooter)}</td></tr>`
      + `</table></body></html>`;
    const text = [C.emailIntro, '', ...rows.map((r) => r.text), ...(more > 0 ? ['', C.emailMore(more)] : []), '', C.emailFooter].join('\n');
    const from = (s.bypassNoticeEmailFrom ?? '').trim() || N.defaultFrom;
    return { from, to: [to], subject: C.emailSubject(items.length, kinds.join(', ')), html, text };
  }

  #told(items: readonly BypassRan[], how: 'phone' | 'email'): void {
    const ids = new Set(items.map((r) => r.id));
    for (const e of this.#log) if (ids.has(e.id) && !e.told.includes(how)) e.told.push(how);
  }
}
