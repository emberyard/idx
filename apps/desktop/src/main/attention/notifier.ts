import type { AttentionItem } from '../host/host-api';
import type { Log } from '../log';
import { badgeCount, badgeText, newAttention, notificationCopy } from './attention';

export interface NotifierDeps {
  list(): Promise<AttentionItem[]>;
  setBadge(text: string): void;
  notify(copy: { title: string; body: string }, onClick: () => void): void;
  appFocused(): boolean;
  projectName(projectId: string): string | undefined;
  focusSession(projectId: string, sessionId: string): void;
  log: Log;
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
    const fresh = this.last === null ? [] : newAttention(this.last, items); // never spam pre-existing items at launch
    this.last = items;
    if (this.d.appFocused()) return;
    for (const item of fresh) {
      this.d.notify(notificationCopy(item, this.d.projectName(item.projectId)), () => this.d.focusSession(item.projectId, item.sessionId));
    }
  }
}
