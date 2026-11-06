/**
 * IDX-997: the desktop chat in a normal browser tab.
 * Off until Settings ▸ Labs ▸ Browser chat is on. The page is served by the phone gateway
 * and uses the pairing cookie. The host's daemon token never reaches the page.
 * Read chats, send a message, and answer a request. Nothing else.
 */
export const DESKTOP_BROWSER = {
  labId: 'desktop.browser',
  pagePath: '/desktop',
  wsPath: '/desktop-ws',
  /** A subset of what a paired phone may already call. */
  methods: [
    'host.ping', 'host.hello', 'project.list', 'session.list', 'session.messages', 'attention.list',
    'session.send', 'session.answerPermission', 'session.result',
  ] as const,
  events: ['session.event', 'attention.changed'] as const,
  copy: {
    name: 'Browser chat',
    title: 'Chats',
    empty: 'No chats yet.',
    pick: 'Pick a chat. Nothing is sent until you do.',
    send: 'Send',
    placeholder: 'Message',
    allow: 'Allow',
    deny: 'Deny',
    connecting: 'Connecting…',
    failed: 'Could not reach this Mac. Trying again.',
    sent: 'Sent.',
    off: 'Browser chat is off. Turn it on in Settings, under Labs.',
    needsPair: 'Pair this browser from Settings on your Mac first.',
    unavailable: 'Browser chat is not available.',
    status: { needs_you: 'Needs you', working: 'Working', error: 'Error', idle: 'Idle', done: 'Done' } as Readonly<Record<string, string>>,
  },
} as const;

/** Needs you first, then working, then the rest. Archived chats stay on the Mac. */
export function orderBrowserChats<T extends { status: string; archived?: boolean; updatedAt?: number }>(rows: readonly T[]): T[] {
  const rank = (status: string): number => (status === 'needs_you' ? 0 : status === 'working' ? 1 : status === 'error' ? 2 : 3);
  return rows.filter((row) => !row.archived).slice().sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
