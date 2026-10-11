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
  notify(copy: { title: string; body: string }, onClick: () => void, actions: NotifyAction[]): void;
  appFocused(): boolean;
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
}

export class AttentionNotifier {
  private last: AttentionItem[] | null = null;
  private inflight: Promise<void> | null = null;
  private again = false;

  constructor(private readonly d: NotifierDeps) {}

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
    this.d.setBadge(badgeText(badgeCount(items)));
    const waiting = dockEntries(items, (id) => this.d.projectName(id));
    const titles = waiting.length > 0 ? await this.d.sessionTitles().catch(() => ({} as Record<string, string>)) : {};
    this.d.setDock(dockEntries(items, (id) => this.d.projectName(id), (id) => titles[id], this.d.appName));
    const fresh = this.last === null ? [] : newAttention(this.last, items); // never spam pre-existing items at launch
    this.last = items;
    if (this.d.appFocused()) return;
    for (const item of fresh) await this.show(item);
  }

  private async show(item: AttentionItem): Promise<void> {
    const open = (): void => this.d.focusSession(item.projectId, item.sessionId);
    const pending = item.kind === 'permission'
      ? await this.d.pendingPermission(item.sessionId).catch((err: unknown) => { this.d.log('warn', `pending permission lookup failed: ${String(err)}`); return null; })
      : null;
    const actions: NotifyAction[] = pending
      ? [{ label: NOTIFY_ACTION.allowOnce, run: async () => { if (!(await this.d.allowOnce(item.sessionId, pending.id).catch(() => false))) open(); } }]
      : [];
    actions.push({ label: NOTIFY_ACTION.open, run: open });
    this.d.notify(notificationCopy(item, this.d.projectName(item.projectId), pending ? permissionLine(pending) : undefined, this.d.appName), open, actions);
  }
}
