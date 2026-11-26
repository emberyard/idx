import { CHAT_PROCESSES } from '#config';
import { toast } from '../ui';

/** ticket 1446: memory is critical and another agent is starting. One warning, in the window in use; the start is never blocked. */
export function showLowMemoryNotice(n: { agents: number }, open: () => void): void {
  if (typeof document !== 'undefined' && !document.hasFocus()) return;
  const c = CHAT_PROCESSES.lowMemory;
  toast({ title: c.title(n.agents), description: c.body, tone: 'warning', action: { label: c.open, onClick: open } });
}
