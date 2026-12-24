import type { HostClient, SessionEvent } from '../host/rpc';

/** What the panel's three lines need. A chat's text, thinking and token counts are for windows that show chats; here they would only cost work. */
const WANTED: ReadonlySet<SessionEvent['type']> = new Set(['session', 'status', 'permission', 'live', 'activity']);

/** ticket 1908: the host client of the Quick entry panel: the same calls, without the streaming of every working chat. */
export function quietClient(base: HostClient): HostClient {
  const on = ((event: string, handler: (p: unknown) => void) => base.on(event as 'session.event', (event === 'session.event'
    ? (p: SessionEvent) => { if (WANTED.has(p.type)) handler(p); }
    : handler) as never)) as HostClient['on'];
  return { ...base, on };
}
