import { EMAIL } from '@idx/protocol/config-email';
import { changelogEntry, compareVersions } from '@idx/protocol/changelog';
import { renderChatDigest, renderRelease, renderUsageLimit, type ChatResult, type ReleaseNote } from '@idx/protocol/email';
import type { HostSettings } from '@idx/protocol/schemas';
import type { BypassNotifier } from './bypass-notifier.js';

const EV = EMAIL.events;
type Mail = Pick<BypassNotifier, 'emailChat' | 'linkBase' | 'canSend' | 'deliver'>;

export interface EventMailerDeps {
  now(): number;
  log(message: string): void;
  settings: { get(): HostSettings };
  /** The last version a release email was handled for ('' = none yet). Kept outside the settings so it never shows up there. */
  releaseSeen: { get(): string; set(version: string): void };
  /** Builds and sends through the same address, key and senders as the Bypass emails. */
  mail: Mail;
  /** The IDX window is in front right now: the person is looking, so no email. */
  focused(): boolean;
  /** The account a chat runs on, by the name the person gave it (null = unknown). */
  accountOf(sessionId: string): string | null;
  /** The running version (HOST_VERSION). */
  version: string;
  home?: string | undefined;
  timeZone?: string | undefined;
  timers?: { set(fn: () => void, ms: number): unknown; clear(t: unknown): void } | undefined;
}

type Outcome = ChatResult['outcome'];

/**
 * IDX-957: the emails that are not about Bypass: a chat you left running finished or failed, an account hit a usage limit, a new version
 * is installed. The same email system and the same address, key and senders as the Bypass emails; each kind has its own switch in
 * Settings (on by default; an email still needs an address and a key). Built so it never spams:
 *   - quiet while IDX is in front (you are looking at it);
 *   - a chat that ran less than `EMAIL.events.minRunMs` is not "left running";
 *   - results that land within `batchMs` leave as one email; failures first;
 *   - one email per chat per kind per `perChatGapMs`; one usage-limit email per account and window per `limitGapMs`;
 *   - at most `dailyCap` event emails a day (the release email is once per version and does not count).
 * Feed it every host broadcast with `observe` (start-host's tap). Nothing here ever blocks a chat.
 */
export class EventMailer {
  readonly #started = new Map<string, number>();
  readonly #sent = new Map<string, number>();
  readonly #limitSeen = new Set<string>();
  #pending: Array<{ sessionId: string; outcome: Outcome; ts: number; tookMs: number }> = [];
  #timer: unknown = undefined;
  #day = '';
  #count = 0;
  #capLogged = false;
  readonly #t: NonNullable<EventMailerDeps['timers']>;

  constructor(private readonly d: EventMailerDeps) {
    this.#t = d.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
  }

  /** Every host broadcast passes here. A torn payload (no chat id, no event object) is ignored: it must not email or throw. */
  observe(event: string, payload: unknown): void {
    try {
      if (typeof payload !== 'object' || payload === null) return;
      if (event === 'chat.finished') { this.#onFinished(payload as { sessionId?: unknown; tookMs?: unknown }); return; }
      if (event !== 'session.event') return;
      const p = payload as { sessionId?: unknown; event?: unknown };
      const ev = p.event;
      if (typeof p.sessionId !== 'string' || p.sessionId === '' || typeof ev !== 'object' || ev === null) return;
      const e = ev as { type?: unknown; status?: unknown; message?: { id: string; parts: ReadonlyArray<{ type: string; kind?: string; limitStatus?: string; resetsAt?: number }> } };
      if (e.type === 'status' && typeof e.status === 'string') this.#onStatus(p.sessionId, e.status);
      else if (e.type === 'message' && typeof e.message === 'object' && e.message !== null) this.#onMessage(p.sessionId, e.message);
    } catch (err) { this.d.log(`event email failed: ${String(err)}`); }
  }

  /** Sends what is waiting now (tests; also what the batch timer does). */
  flush(): Promise<void> {
    if (this.#timer !== undefined) { this.#t.clear(this.#timer); this.#timer = undefined; }
    const items = this.#pending;
    this.#pending = [];
    return this.#sendChats(items);
  }

  #on(key: 'emailChatFinished' | 'emailChatFailed' | 'emailUsageLimit' | 'emailRelease'): boolean { return this.d.settings.get()[key] ?? true; }

  #onStatus(sessionId: string, status: string): void {
    const now = this.d.now();
    if (status === 'working') { if (!this.#started.has(sessionId)) this.#started.set(sessionId, now); return; }
    if (status !== 'error') { if (status === 'done' || status === 'idle') this.#started.delete(sessionId); return; }
    const began = this.#started.get(sessionId);
    this.#started.delete(sessionId);
    if (began !== undefined) this.#queue(sessionId, 'failed', now - began);
  }

  /** IDX-1883: "finished" comes from the one owed notice (per message the person sent), with the time since that message. */
  #onFinished(p: { sessionId?: unknown; tookMs?: unknown }): void {
    if (typeof p.sessionId === 'string' && p.sessionId !== '' && typeof p.tookMs === 'number') this.#queue(p.sessionId, 'finished', p.tookMs);
  }

  #queue(sessionId: string, outcome: Outcome, tookMs: number): void {
    const now = this.d.now();
    if (!this.#on(outcome === 'finished' ? 'emailChatFinished' : 'emailChatFailed')) return;
    if (tookMs < EV.minRunMs) return;
    if (this.d.focused()) return;
    const key = `${sessionId}:${outcome}`;
    if (now - (this.#sent.get(key) ?? -Infinity) < EV.perChatGapMs) return;
    this.#sent.set(key, now);
    this.#pending.push({ sessionId, outcome, ts: now, tookMs });
    if (this.#timer === undefined) this.#timer = this.#t.set(() => { this.#timer = undefined; void this.flush(); }, EV.batchMs);
  }

  /** The cap for today. True = this email may go (and is counted). */
  #allow(): boolean {
    const day = new Date(this.d.now()).toDateString();
    if (day !== this.#day) { this.#day = day; this.#count = 0; this.#capLogged = false; }
    if (this.#count >= EV.dailyCap) {
      if (!this.#capLogged) { this.#capLogged = true; this.d.log(`event emails: daily cap of ${EV.dailyCap} reached, the rest wait until tomorrow`); }
      return false;
    }
    this.#count += 1;
    return true;
  }

  async #sendChats(items: ReadonlyArray<{ sessionId: string; outcome: Outcome; ts: number; tookMs: number }>): Promise<void> {
    if (items.length === 0 || this.d.focused() || !this.d.mail.canSend() || !this.#allow()) return;
    const base = await this.d.mail.linkBase();
    const results: ChatResult[] = items.map((i) => ({ chat: this.d.mail.emailChat(i.sessionId, base), outcome: i.outcome, ts: i.ts, tookMs: i.tookMs }));
    const m = renderChatDigest(results, { now: this.d.now(), home: this.d.home, timeZone: this.d.timeZone });
    await this.d.mail.deliver(m, items.length === 1 ? `chat-${items[0]!.outcome}` : 'chat-digest');
  }

  #onMessage(sessionId: string, m: { id: string; parts: ReadonlyArray<{ type: string; kind?: string; limitStatus?: string; resetsAt?: number }> }): void {
    if (!Array.isArray(m.parts)) return;
    const hit = m.parts.find((p) => typeof p === 'object' && p !== null && p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected');
    if (!hit || !this.#on('emailUsageLimit') || this.d.focused()) return;
    const now = this.d.now();
    const account = this.d.accountOf(sessionId) ?? 'Your account';
    // The notice does not name the window: a reset more than a day away is the weekly one.
    const window = hit.resetsAt === undefined ? 'current' : hit.resetsAt - now > EV.weeklyAfterMs ? 'weekly' : '5-hour';
    const key = `${account}|${window}`;
    if (now - (this.#sent.get(key) ?? -Infinity) < EV.limitGapMs || this.#limitSeen.has(m.id)) return;
    this.#limitSeen.add(m.id);
    if (!this.d.mail.canSend() || !this.#allow()) return;
    this.#sent.set(key, now);
    void (async () => {
      const base = await this.d.mail.linkBase();
      const email = renderUsageLimit({ account, window, percent: 100, resetsAt: hit.resetsAt, state: 'hit', chats: [this.d.mail.emailChat(sessionId, base)] }, { now, home: this.d.home, timeZone: this.d.timeZone });
      await this.d.mail.deliver(email, 'usage-limit');
    })();
  }

  /**
   * The first start of a newer version than the last one handled: one release email with what is new. The very first start only records the
   * version (no email for an install). The version is recorded even when the switch is off or no address is set, so turning email on later
   * never sends an old release.
   */
  async checkRelease(): Promise<void> {
    const v = this.d.version;
    const seen = this.d.releaseSeen.get();
    if (seen === v) return;
    try { this.d.releaseSeen.set(v); } catch (err) { this.d.log(`release email: could not record the version: ${String(err)}`); return; }
    if (seen === '' || compareVersions(v, seen) <= 0 || !this.#on('emailRelease') || !this.d.mail.canSend()) return;
    const e = changelogEntry(v);
    const headline = e?.headlines[0];
    if (!e || !headline) return;
    const note: ReleaseNote = { version: v, headline, date: Date.parse(`${e.date}T12:00:00Z`) || undefined, new: [...(e.new ?? [])], better: [...(e.improved ?? [])], fixed: [...(e.fixed ?? [])] };
    await this.d.mail.deliver(renderRelease(note, { now: this.d.now(), timeZone: this.d.timeZone }), 'release');
  }
}
