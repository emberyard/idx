import { HEALTH } from '#config';
import type { HealthNotice } from '../host/rpc';
import { toast } from '../ui';

/** Ticket 521: the one in-app notice for a warning that kept repeating. Only the window in use shows it (several windows share one host). */
export function showHealthNotice(n: HealthNotice, open: () => void): void {
  if (typeof document !== 'undefined' && !document.hasFocus()) return;
  toast({
    title: HEALTH.copy.noticeTitle(n.count),
    description: n.explanation ?? n.message,
    tone: n.level === 'error' ? 'error' : 'warning',
    action: { label: HEALTH.copy.noticeOpen, onClick: open },
  });
}
