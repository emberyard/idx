import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import type { EventMap } from '../host/rpc';
import { toast } from '../ui';

const KEY = 'idx.diskNotice';

/** ticket 1867: one calm notice for low disk space. Only the window in use; the same level again only after `remindMs` (all windows share the mark). */
export function showDiskNotice(n: EventMap['disk.low'], open: () => void, now: number = Date.now()): void {
  if (typeof document !== 'undefined' && !document.hasFocus()) return;
  let last: { level?: string; at?: number } = {};
  try { last = JSON.parse(localStorage.getItem(KEY) ?? '{}') as typeof last; } catch { /* no mark */ }
  const worse = n.level === 'very-low' && last.level !== 'very-low';
  if (!worse && typeof last.at === 'number' && now - last.at < DISK_SPACE.remindMs) return;
  try { localStorage.setItem(KEY, JSON.stringify({ level: n.level, at: now })); } catch { /* shown again next time */ }
  const c = DISK_SPACE.copy;
  toast({ title: c.title(n.freeBytes, n.level === 'very-low'), description: c.body(n.appBytes, n.parts), tone: 'warning', action: { label: c.open, onClick: open } });
}

const ARCHIVE_KEY = 'idx.archiveFullTold';

/** ticket 1933: the chat-file copies stopped at their size limit: said once per limit, in the window in use. Nothing is deleted. */
export function showArchiveFull(n: EventMap['usage.archiveFull'], open: () => void): void {
  if (typeof document !== 'undefined' && !document.hasFocus()) return;
  try {
    if (localStorage.getItem(ARCHIVE_KEY) === String(n.capBytes)) return;
    localStorage.setItem(ARCHIVE_KEY, String(n.capBytes));
  } catch { return; }
  toast({ title: n.line, tone: 'warning', action: { label: DISK_SPACE.copy.changeLimit, onClick: open } });
}
