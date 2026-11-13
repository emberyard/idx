import { ATTENTION, PRODUCT_NAME } from '@idx/protocol/config';
import type { AttentionItem, PendingPermission } from '../host/host-api';
import type { Log } from '../log';
import { NOTIFY_ACTION, badgeCount, badgeText, type DockEntry, dockEntries, newAttention, notificationCopy, permissionLine } from './attention';

/** A notification button. macOS shows them only for a signed app with NSUserNotificationAlertStyle=alert. */
export interface NotifyAction { label: string; run(): void | Promise<void> }

export interface NotifierDeps {
  list(): Promise<AttentionItem[]>;
  setBadge(text: string): void;
  /** The Dock menu's "waiting on you" rows. */
  setDock(entries: DockEntry[]): void;
  notify(copy: { title: string; body: string }, onClick: () => void, actions: NotifyAction[], opts?: { silent: boolean }): void;
  /**
   * IDX-416: the chat in front of the focused window (null when no window of IDX is focused). A notification is for a chat he is
   * NOT looking at: another chat or project in front, or the window unfocused (then this is null).
   */
  viewing(): { projectId: string; sessionId: string | null } | null;
  /** IDX-416: Settings ▸ General (host settings): notify at all, with the notification sound, and (IDX-636, opt-in) for finished replies. */
  prefs(): Promise<{ enabled: boolean; sound: boolean; finished?: boolean }>;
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

  /** 'show' = notify now; 'cooldown' = this chat notified a moment ago (dropped); 'held' = over the burst (summarised). */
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

  /** ms until the burst window frees a slot (for the summary). */
  waitMs(now: number): number {
    const oldest = this.sent[0];
    return oldest === undefined ? 0 : Math.max(0, this.o.windowMs - (now - oldest));
  }
}

export class AttentionNotifier {
  private last: AttentionItem[] | null = null;
  private inflight: Promise<void> | null = null;
  private again = false;
  private readonly limiter = new NotifyLimiter();
  private summaryTimer = false;
  /** Session ids whose notification was held for the summary. Cleared only once that summary is shown, or once none of them still wait off-screen. */
  private heldSessions: string[] = [];
  /** Items whose notification threw. They stay new on the next refresh. */
  private unshown = new Set<string>();
  /** IDX-636: each window's Needs you list (chat ids), from the renderer's `needsYouList`. */
  private readonly reported = new Map<string, readonly string[]>();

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
    const prefs = await this.d.prefs().catch(() => ({ enabled: true, sound: false, finished: false }));
    if (!prefs.enabled) return;
    // IDX-416: never for the chat he is looking at (the focused window's front chat); everything else is news.
    // IDX-636: a finished reply notifies only when he turned "Notify when a chat finishes" on (default off).
    const unseen = fresh.filter((i) => !this.looking(i.sessionId) && (i.kind !== 'done' || prefs.finished === true));
    let bounced = false;
    for (const item of unseen) {
      // One cooldown per chat AND kind: a finished reply must never swallow the permission prompt that follows it.
      const at = this.now();
      const gate = `${item.sessionId}|${item.kind === 'done' ? 'done' : 'ask'}`;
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
      }
      if (take !== 'cooldown' && item.kind !== 'done' && !bounced) { bounced = true; this.d.bounce(); }
    }
  }

  private looking(sessionId: string): boolean {
    return this.d.viewing()?.sessionId === sessionId;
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
      // Nothing held is still waiting off-screen (the user is looking at those chats, or they finished). Forget them.
      if (still.length === 0) {
        this.heldSessions = [];
        this.limiter.held = 0;
        return;
      }
      this.heldSessions = [];
      this.limiter.held = 0;
      const first = still[0]!;
      const n = still.length;
      this.d.notify({ title: this.d.appName ?? PRODUCT_NAME, body: `${n === 1 ? '1 more chat needs' : `${n} more chats need`} you` }, () => this.d.focusSession(first.projectId, first.sessionId), [], { silent: true });
    };
    (this.d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms)))(run, Math.max(ATTENTION.notifySummaryMinDelayMs, this.limiter.waitMs(this.now())));
  }

  private async show(item: AttentionItem, sound: boolean): Promise<void> {
    const open = (): void => this.d.focusSession(item.projectId, item.sessionId);
    const pending = item.kind === 'permission'
      ? await this.d.pendingPermission(item.sessionId).catch((err: unknown) => { this.d.log('warn', `pending permission lookup failed: ${String(err)}`); return null; })
      : null;
    const actions: NotifyAction[] = pending
      ? [{ label: NOTIFY_ACTION.allowOnce, run: async () => { if (!(await this.d.allowOnce(item.sessionId, pending.id).catch(() => false))) open(); } }]
      : [];
    actions.push({ label: NOTIFY_ACTION.open, run: open });
    const chatTitle = (await this.d.sessionTitles().catch(() => ({} as Record<string, string>)))[item.sessionId];
    this.d.notify(notificationCopy(item, this.d.projectName(item.projectId), pending ? permissionLine(pending) : undefined, this.d.appName, chatTitle), open, actions, { silent: !sound });
  }
}
