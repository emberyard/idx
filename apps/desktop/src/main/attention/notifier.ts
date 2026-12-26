import { attentionKindToInbox, shouldNotify, type KindFlags } from '@idx/protocol/attention-inbox';
import { ATTENTION, FINISH_NOTICE, PRODUCT_NAME } from '@idx/protocol/config';
import type { AttentionItem, InboxNotice, PendingPermission } from '../host/host-api';
import type { Log } from '../log';
import { NOTIFY_ACTION, badgeCount, badgeText, type DockEntry, dockEntries, newAttention, noticeTitle, notificationCopy, permissionLine } from './attention';

/** A notification button. macOS shows them only for a signed app with NSUserNotificationAlertStyle=alert. */
export interface NotifyAction { label: string; run(): void | Promise<void> }

export interface NotifierDeps {
  list(): Promise<AttentionItem[]>;
  setBadge(text: string): void;
  /** The Dock menu's "waiting on you" rows. */
  setDock(entries: DockEntry[]): void;
  /** IDX-1883: `id` = one notice per chat (a new one replaces the old one); `groupId` = stacked per project. */
  notify(copy: { title: string; body: string }, onClick: () => void, actions: NotifyAction[], opts?: { silent: boolean; id?: string; groupId?: string }): void;
  /** IDX-1883: takes a notice out of Notification Center (also one an earlier run left there). */
  withdraw?(id: string): void;
  /** IDX-1883: IDX's notices still in Notification Center; empty where the system cannot say. */
  delivered?(): Promise<Array<{ id: string; body: string }>>;
  /**
   * IDX-416: the chat in front of the focused window (null when no window of IDX is focused). A notification is for a chat he is
   * NOT looking at: another chat or project in front, or the window unfocused (then this is null).
   */
  viewing(): { projectId: string; sessionId: string | null } | null;
  /**
   * Notification choices. A missing kind flag means on. Quiet hours are local clock hours; a missing side means off.
   * `finished` is the existing "when a chat finishes" switch (long runs).
   */
  prefs(): Promise<{
    enabled: boolean; sound: boolean; finished?: boolean;
    approval?: boolean; question?: boolean; failure?: boolean; limit?: boolean; worker?: boolean;
    quietStart?: number | null; quietEnd?: number | null;
  }>;
  /** IDX-636: the windows still open (a closed window's Needs you report is dropped). Absent = keep every report. */
  windowIds?: () => readonly string[];
  /** IDX-416: one Dock bounce (something needs you and he is not looking). */
  bounce(): void;
  projectName(projectId: string): string | undefined;
  focusSession(projectId: string, sessionId: string): void;
  /** Titles of live sessions by id (for Dock rows); empty on failure. */
  sessionTitles(): Promise<Record<string, string>>;
  /** The session's oldest unresolved permission, or null. */
  pendingPermission(sessionId: string): Promise<PendingPermission | null>;
  /** Answers exactly that permission with "allow"; false when the host refused (already answered, gone). */
  allowOnce(sessionId: string, permissionId: string): Promise<boolean>;
  /** Answers exactly that permission with "deny". Absent: the banner offers Allow and Open only. */
  denyOnce?(sessionId: string, permissionId: string): Promise<boolean>;
  /** Session ids put away for a while. A failure here is an empty set, so a banner is not lost to a hiccup. */
  snoozedIds?(): Promise<string[]>;
  /** Local clock hour 0–23. Tests pass a fixed hour; the app uses the clock. */
  hour?(): number;
  /** Limits and waiting workers. The first successful read is remembered and not announced. */
  extra?(): Promise<InboxNotice[]>;
  log: Log;
  /** IDX-52: fallback title (no project name): the running identity's name. Defaults to PRODUCT_NAME. */
  appName?: string;
  /** IDX-116: clock + timers (tests). */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

/** IDX-116: how many notifications may go out now, per chat and across chats. */
export class NotifyLimiter {
  private readonly lastBySession = new Map<string, number>();
  private sent: number[] = [];
  held = 0;
  constructor(private readonly o: { cooldownMs: number; burstMax: number; windowMs: number } = { cooldownMs: ATTENTION.notifyCooldownMs, burstMax: ATTENTION.notifyBurstMax, windowMs: ATTENTION.notifyBurstWindowMs }) {}

  /** 'show' = notify now; 'cooldown' = this chat notified a moment ago (the caller tries again); 'held' = over the burst (summarised). */
  take(sessionId: string, now: number): 'show' | 'cooldown' | 'held' {
    for (const [id, t] of this.lastBySession) if (now - t >= this.o.cooldownMs) this.lastBySession.delete(id);
    const last = this.lastBySession.get(sessionId);
    if (last !== undefined && now - last < this.o.cooldownMs) return 'cooldown';
    this.sent = this.sent.filter((t) => now - t < this.o.windowMs);
    if (this.sent.length >= this.o.burstMax) { this.held++; this.lastBySession.set(sessionId, now); return 'held'; }
    this.sent.push(now);
    this.lastBySession.set(sessionId, now);
    return 'show';
  }

  /** A notification that threw never went out, so it must not spend the cooldown or a burst slot. */
  giveBack(sessionId: string, now: number): void {
    this.lastBySession.delete(sessionId);
    const i = this.sent.lastIndexOf(now);
    if (i >= 0) this.sent.splice(i, 1);
  }

  /** What this chat was last told about is over: the next thing is new. */
  release(sessionId: string): void {
    this.lastBySession.delete(sessionId);
  }

  /** ms until this chat's cooldown ends. */
  cooldownLeft(sessionId: string, now: number): number {
    const last = this.lastBySession.get(sessionId);
    return last === undefined ? 0 : Math.max(0, this.o.cooldownMs - (now - last));
  }

  /** ms until the burst window frees a slot (for the summary). */
  waitMs(now: number): number {
    const oldest = this.sent[0];
    return oldest === undefined ? 0 : Math.max(0, this.o.windowMs - (now - oldest));
  }
}

/** Ticket 1916: a scheduled run that did not end well. `sessionId` null = no chat was made. */
export interface ScheduledNotice { projectId: string; sessionId: string | null; title: string; body: string }

/** IDX-1883: the host's one "finished" notice for a message the person sent. */
export interface FinishedChat { sessionId: string; projectId: string; body: string }

export class AttentionNotifier {
  private last: AttentionItem[] | null = null;
  private inflight: Promise<void> | null = null;
  private again = false;
  private readonly limiter = new NotifyLimiter();
  /** ticket 1921: finished replies spend their own burst, so they never push a request into the summary. */
  private readonly finishedLimiter = new NotifyLimiter();
  private summaryTimer = false;
  private retryTimer = false;
  private heldFinished: string[] = [];
  /** Session ids whose notification was held for the summary. Cleared only once that summary is shown, or once none of them still wait off-screen. */
  private heldSessions: string[] = [];
  /** Items whose notification threw. They stay new on the next refresh. */
  private unshown = new Set<string>();
  /** IDX-636: each window's Needs you list (chat ids), from the renderer's `needsYouList`. */
  private readonly reported = new Map<string, readonly string[]>();
  /** IDX-1883: the notice each chat has up: the attention kind it speaks for, or `extra:<id>`. */
  private readonly shown = new Map<string, string>();
  private leftoversCleared = false;
  /** Limits and workers already seen. Null until the first successful read, which is not announced. */
  private extraSeen: Set<string> | null = null;

  constructor(private readonly d: NotifierDeps) {}

  /** IDX-636: a window reports its Needs you list; the Dock badge follows at once. */
  report(windowId: string, sessionIds: readonly string[]): void {
    const prev = this.reported.get(windowId);
    if (prev && prev.length === sessionIds.length && prev.every((x, i) => x === sessionIds[i])) return;
    this.reported.set(windowId, [...sessionIds]);
    this.applyBadge();
  }

  /** IDX-636: forget a closed window's report. */
  dropWindow(windowId: string): void {
    if (this.reported.delete(windowId)) this.applyBadge();
  }

  private applyBadge(): void {
    const live = this.d.windowIds?.();
    if (live) for (const id of [...this.reported.keys()]) if (!live.includes(id)) this.reported.delete(id);
    this.d.setBadge(badgeText(badgeCount(this.last ?? [], this.reported.values())));
  }

  private now(): number { return (this.d.now ?? Date.now)(); }

  refresh(): Promise<void> {
    if (this.inflight) { this.again = true; return this.inflight; }
    this.inflight = (async () => {
      do { this.again = false; await this.refreshOnce(); } while (this.again);
    })().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  private async refreshOnce(): Promise<void> {
    let items: AttentionItem[];
    try {
      items = await this.d.list();
    } catch (err) {
      this.d.log('warn', `attention.list failed: ${String(err)}`);
      return;
    }
    const waiting = dockEntries(items, (id) => this.d.projectName(id));
    const titles = waiting.length > 0 ? await this.d.sessionTitles().catch(() => ({} as Record<string, string>)) : {};
    this.d.setDock(dockEntries(items, (id) => this.d.projectName(id), (id) => titles[id], this.d.appName));
    const prev = this.last === null ? null : this.last.filter((i) => !this.unshown.has(this.itemKey(i)));
    const fresh = prev === null ? [] : newAttention(prev, items); // never spam pre-existing items at launch
    this.unshown.clear();
    this.last = items;
    this.applyBadge();
    // Answered or dismissed: the next request of that chat (or error) is new, whenever it comes.
    for (const i of prev ?? []) {
      if (i.kind !== 'done' && !items.some((x) => x.sessionId === i.sessionId && x.kind === i.kind)) this.limiter.release(this.gate(i));
    }
    const { prefs, allowed } = await this.rules();
    // A kind switched off, or quiet hours, silences the banner and the Dock bounce. The badge is already set.
    // IDX-1883: a finished reply is not announced from its unread mark: the host says once per message the person sent (`finished`).
    const unseen = fresh.filter((i) => i.kind !== 'done' && !this.looking(i.sessionId) && allowed(i.kind, i.sessionId));
    let bounced = false;
    for (const item of unseen) {
      // One cooldown per chat AND kind: a finished reply must never swallow the permission prompt that follows it.
      const at = this.now();
      const gate = this.gate(item);
      const take = this.limiter.take(gate, at);
      if (take === 'show') {
        try {
          await this.show(item, prefs.sound);
        } catch (err) {
          this.limiter.giveBack(gate, at);
          this.d.log('warn', `attention notify failed: ${String(err)}`);
          this.unshown.add(this.itemKey(item));
          continue;
        }
      } else if (take === 'held') {
        this.heldSessions.push(item.sessionId);
        this.scheduleSummary();
      } else {
        // Delayed, never dropped: it stays new, and is looked at again when the cooldown ends.
        this.unshown.add(this.itemKey(item));
        this.retryAfter(this.limiter.cooldownLeft(gate, at));
      }
      if (take !== 'cooldown' && !bounced) { bounced = true; this.d.bounce(); }
    }
    // Answered, dismissed, working again, archived or seen: what the notice said is over, so it goes.
    for (const [sessionId, about] of this.shown) {
      if (!about.startsWith('extra:') && !items.some((i) => i.sessionId === sessionId && i.kind === about)) this.withdraw(sessionId);
    }
    await this.clearLeftovers(items);
    await this.noteExtras(prefs.sound, allowed);
  }

  /** IDX-1883: the chat finished what the person asked. Same switches, quiet hours and "not while you look at it" as every notice. */
  async finished(n: FinishedChat): Promise<void> {
    const { prefs, allowed } = await this.rules();
    if (this.looking(n.sessionId) || !allowed('done', n.sessionId)) return;
    const at = this.now();
    const gate = `${n.sessionId}|done`;
    const take = this.finishedLimiter.take(gate, at);
    if (take === 'held') { this.heldFinished.push(n.sessionId); this.scheduleSummary(); }
    if (take !== 'show') return;
    try {
      const title = (await this.d.sessionTitles().catch(() => ({} as Record<string, string>)))[n.sessionId];
      const open = (): void => this.d.focusSession(n.projectId, n.sessionId);
      this.d.notify({ title: noticeTitle(this.d.projectName(n.projectId), title, this.d.appName), body: n.body }, open, [{ label: NOTIFY_ACTION.open, run: open }], this.opts(prefs.sound, n.sessionId, n.projectId));
      this.shown.set(n.sessionId, 'done');
    } catch (err) {
      this.finishedLimiter.giveBack(gate, at);
      this.d.log('warn', `finished notify failed: ${String(err)}`);
    }
  }

  /** Ticket 1916: a scheduled run failed, was skipped or was cut off. The "something failed" switch and quiet hours apply. */
  async scheduled(n: ScheduledNotice, openProject: (projectId: string) => void): Promise<void> {
    const { prefs, allowed } = await this.rules();
    if (!allowed('error', n.sessionId ?? '')) return;
    const open = (): void => { if (n.sessionId) this.d.focusSession(n.projectId, n.sessionId); else openProject(n.projectId); };
    try {
      this.d.notify({ title: noticeTitle(this.d.projectName(n.projectId), n.title, this.d.appName), body: n.body }, open, [{ label: NOTIFY_ACTION.open, run: open }], { silent: !prefs.sound });
    } catch (err) { this.d.log('warn', `schedule notify failed: ${String(err)}`); }
  }

  /** IDX-1883: a window changed what it shows or took focus: the notice of the chat in front goes. */
  looked(): void {
    const sessionId = this.d.viewing()?.sessionId;
    if (sessionId) this.withdraw(sessionId);
  }

  private withdraw(sessionId: string): void {
    this.shown.delete(sessionId);
    try { this.d.withdraw?.(FINISH_NOTICE.noticeId(sessionId)); } catch (err) { this.d.log('warn', `notification withdraw failed: ${String(err)}`); }
  }

  private opts(sound: boolean, sessionId: string, projectId: string): { silent: boolean; id: string; groupId: string } {
    return { silent: !sound, id: FINISH_NOTICE.noticeId(sessionId), groupId: FINISH_NOTICE.groupId(projectId) };
  }

  /** Once per run: notices an earlier run left behind (finished ones, and requests nothing waits on any more). */
  private async clearLeftovers(items: readonly AttentionItem[]): Promise<void> {
    if (this.leftoversCleared || !this.d.delivered) return;
    this.leftoversCleared = true;
    const left = await this.d.delivered().catch(() => [] as Array<{ id: string; body: string }>);
    for (const n of left) {
      const finished = n.body === FINISH_NOTICE.fallbackBody || n.body.endsWith(`: ${FINISH_NOTICE.fallbackBody}`);
      const sessionId = n.id.startsWith(FINISH_NOTICE.noticeIdPrefix) ? n.id.slice(FINISH_NOTICE.noticeIdPrefix.length) : null;
      const waiting = sessionId === null ? undefined : items.find((i) => i.sessionId === sessionId && i.kind !== 'done');
      if (sessionId !== null && waiting) { if (!this.shown.has(sessionId)) this.shown.set(sessionId, waiting.kind); continue; }
      if (sessionId !== null || finished) { try { this.d.withdraw?.(n.id); } catch { /* left where it is */ } }
    }
  }

  private async rules(): Promise<{ prefs: Awaited<ReturnType<NotifierDeps['prefs']>>; allowed: (kind: AttentionItem['kind'] | InboxNotice['kind'], sessionId: string) => boolean }> {
    const prefs = await this.d.prefs().catch((): Awaited<ReturnType<NotifierDeps['prefs']>> => ({ enabled: true, sound: false, finished: false }));
    const snoozed = new Set(this.d.snoozedIds ? await this.d.snoozedIds().catch(() => [] as string[]) : []);
    const hour = this.d.hour?.() ?? new Date(this.now()).getHours();
    const flags: KindFlags = {
      ...(prefs.approval !== undefined ? { approval: prefs.approval } : {}),
      ...(prefs.question !== undefined ? { question: prefs.question } : {}),
      ...(prefs.failure !== undefined ? { failure: prefs.failure } : {}),
      ...(prefs.limit !== undefined ? { limit: prefs.limit } : {}),
      ...(prefs.worker !== undefined ? { worker: prefs.worker } : {}),
    };
    const allowed = (kind: AttentionItem['kind'] | InboxNotice['kind'], sessionId: string): boolean => {
      if (snoozed.has(sessionId)) return false;
      const inboxKind = kind === 'limit' || kind === 'worker' ? kind : attentionKindToInbox(kind);
      return shouldNotify({ master: prefs.enabled, kind: inboxKind, flags, finished: prefs.finished === true, quietStart: prefs.quietStart ?? null, quietEnd: prefs.quietEnd ?? null, hour });
    };
    return { prefs, allowed };
  }

  /** The first read is remembered and not announced. Later arrivals follow the same kind and quiet-hour rules. */
  private async noteExtras(sound: boolean, allowed: (kind: InboxNotice['kind'], sessionId: string) => boolean): Promise<void> {
    if (!this.d.extra) return;
    const extras = await this.d.extra().catch(() => [] as InboxNotice[]);
    if (this.extraSeen === null) { this.extraSeen = new Set(extras.map((e) => e.id)); return; }
    const live = new Set(extras.map((e) => e.id));
    for (const id of this.extraSeen) if (!live.has(id)) this.extraSeen.delete(id);
    for (const [sessionId, about] of this.shown) if (about.startsWith('extra:') && !live.has(about.slice('extra:'.length))) this.withdraw(sessionId);
    for (const extra of extras) {
      if (this.extraSeen.has(extra.id)) continue;
      this.extraSeen.add(extra.id);
      if (this.looking(extra.sessionId) || !allowed(extra.kind, extra.sessionId)) continue;
      const open = (): void => this.d.focusSession(extra.projectId, extra.sessionId);
      this.d.notify({ title: extra.title, body: extra.body }, open, [{ label: NOTIFY_ACTION.open, run: open }], this.opts(sound, extra.sessionId, extra.projectId));
      this.shown.set(extra.sessionId, `extra:${extra.id}`);
    }
  }

  private looking(sessionId: string): boolean {
    return this.d.viewing()?.sessionId === sessionId;
  }

  /** An error never waits behind a request of the same chat. */
  private gate(i: AttentionItem): string {
    return `${i.sessionId}|${i.kind === 'error' ? 'error' : 'ask'}`;
  }

  private retryAfter(ms: number): void {
    if (this.retryTimer) return;
    this.retryTimer = true;
    this.later(() => { this.retryTimer = false; void this.refresh(); }, ms);
  }

  private later(fn: () => void, ms: number): void {
    (this.d.setTimer ?? ((f: () => void, t: number) => setTimeout(f, t)))(fn, ms);
  }

  private itemKey(i: AttentionItem): string {
    return `${i.sessionId}|${i.kind}|${String(i.since)}`;
  }

  /** Held-back notifications become one "N more need you" when the burst window ends (if any still wait). */
  private scheduleSummary(): void {
    if (this.summaryTimer) return;
    this.summaryTimer = true;
    const run = (): void => {
      this.summaryTimer = false;
      const ids = this.heldSessions;
      const still = (this.last ?? []).filter((i) => i.kind !== 'done' && ids.includes(i.sessionId) && !this.looking(i.sessionId));
      const finished = [...new Set(this.heldFinished)].filter((id) => !this.looking(id));
      this.heldSessions = [];
      this.heldFinished = [];
      this.limiter.held = 0;
      this.finishedLimiter.held = 0;
      // Nothing held is still waiting off-screen (the person is looking at those chats, or they were answered).
      const first = still[0];
      if (!first && finished.length === 0) return;
      const open = (): void => {
        if (first) { this.d.focusSession(first.projectId, first.sessionId); return; }
        const item = (this.last ?? []).find((i) => i.sessionId === finished[0]);
        if (item) this.d.focusSession(item.projectId, item.sessionId);
      };
      this.d.notify({ title: this.d.appName ?? PRODUCT_NAME, body: ATTENTION.copy.summary(finished.length, still.length) }, open, [], { silent: true });
    };
    this.later(run, Math.max(ATTENTION.notifySummaryMinDelayMs, this.limiter.waitMs(this.now()), this.finishedLimiter.waitMs(this.now())));
  }

  private async show(item: AttentionItem, sound: boolean): Promise<void> {
    const open = (): void => this.d.focusSession(item.projectId, item.sessionId);
    const pending = item.kind === 'permission'
      ? await this.d.pendingPermission(item.sessionId).catch((err: unknown) => { this.d.log('warn', `pending permission lookup failed: ${String(err)}`); return null; })
      : null;
    const actions: NotifyAction[] = [];
    if (pending) {
      actions.push({ label: NOTIFY_ACTION.allow, run: async () => { if (!(await this.d.allowOnce(item.sessionId, pending.id).catch(() => false))) open(); } });
      if (this.d.denyOnce) actions.push({ label: NOTIFY_ACTION.deny, run: async () => { if (!(await this.d.denyOnce!(item.sessionId, pending.id).catch(() => false))) open(); } });
    }
    actions.push({ label: NOTIFY_ACTION.open, run: open });
    const chatTitle = (await this.d.sessionTitles().catch(() => ({} as Record<string, string>)))[item.sessionId];
    this.d.notify(notificationCopy(item, this.d.projectName(item.projectId), pending ? permissionLine(pending) : undefined, this.d.appName, chatTitle), open, actions, this.opts(sound, item.sessionId, item.projectId));
    this.shown.set(item.sessionId, item.kind);
  }
}
