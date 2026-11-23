import { PHONE_FIND } from '@idx/protocol/config-phone-find';

/** What main needs of a find request: who asks and until when. The numbers stay in the window's prompt, never in a notification. */
export interface FindAsk { id: string; name: string; expiresAt: number }

export interface PhoneFindNoticeDeps {
  /** True while one of this app's windows is in front (the prompt is already in view). */
  focused(): boolean;
  /** Posts a silent system notification; the handle withdraws it. */
  notify(copy: { title: string; body: string }, onClick: () => void): { close(): void };
  /** Brings the app's window forward and focused (the prompt is in every window). */
  bringForward(): void;
  now?: () => number;
}

/**
 * ticket 1356: while a phone on this Wi-Fi waits for the owner's click and no app window is in front, ONE silent system notification per
 * request id. Clicking it brings the window forward, where the prompt already shows. It is withdrawn once the request is answered, ends
 * or is replaced, and is never posted again for the same id (not on a later blur, not on a repeated status).
 * R4-10: at most `PHONE_FIND.notify.perMinute` a minute and `per10Min` in 10 minutes overall, and it never carries the phone's name
 * (fixed wording), so a stranger on the Wi-Fi cannot use it to spam the owner or to imitate app text.
 */
export class PhoneFindNotice {
  private request: FindAsk | null = null;
  private readonly posted = new Set<string>();
  private live: { id: string; close(): void } | null = null;
  private sent: number[] = [];
  private readonly now: () => number;

  constructor(private readonly d: PhoneFindNoticeDeps) {
    this.now = d.now ?? Date.now;
  }

  /** Every `phone.changed` and the status read on (re)connect. Absent = no request waits. */
  update(request: FindAsk | null | undefined): void {
    const next = request && request.expiresAt > this.now() ? request : null;
    if (this.live && this.live.id !== next?.id) this.withdraw();
    this.request = next;
    this.maybePost();
  }

  /** The app lost focus: a request that arrived while it was in front now gets its one notification. */
  blurred(): void {
    this.maybePost();
  }

  private maybePost(): void {
    const r = this.request;
    if (!r || this.posted.has(r.id) || r.expiresAt <= this.now() || this.d.focused()) return;
    const t = this.now();
    this.sent = this.sent.filter((x) => t - x < 10 * 60_000);
    if (this.sent.length >= PHONE_FIND.notify.per10Min || this.sent.filter((x) => t - x < 60_000).length >= PHONE_FIND.notify.perMinute) return;
    this.sent.push(t);
    this.posted.add(r.id);
    if (this.posted.size > 50) this.posted.delete(this.posted.values().next().value as string);
    const C = PHONE_FIND.copy;
    const handle = this.d.notify({ title: C.notifyTitle, body: C.notifyBody }, () => {
      if (this.live?.id === r.id) this.live = null;
      this.d.bringForward();
    });
    this.live = { id: r.id, close: () => handle.close() };
  }

  private withdraw(): void {
    const l = this.live;
    this.live = null;
    try { l?.close(); } catch { /* already gone */ }
  }
}
