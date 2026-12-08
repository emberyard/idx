/**
 * IDX-997: the desktop chat in a normal browser tab.
 * Off until Settings ▸ Data and about ▸ Labs ▸ Browser chat is on. The page is served by the phone gateway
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
    connected: 'Connected',
    you: 'You',
    agent: 'IDX',
    quiet: 'This chat has no text yet.',
    off: 'Browser chat is off. Turn it on in Settings, under Labs.',
    needsPair: 'Pair this browser from Settings on your Mac first.',
    unavailable: 'Browser chat is not available.',
    status: { needs_you: 'Needs you', working: 'Working', error: 'Error', idle: 'Ready', done: 'Done' } as Readonly<Record<string, string>>,
    keys: 'J and K move. Enter opens. A allows. D denies. Escape leaves the message box.',
  },
} as const;

export type BrowserChord = 'down' | 'up' | 'open' | 'allow' | 'deny' | 'list';

/** Keys for the browser chat. Typing in the message box keeps letters. Escape always leaves the box. */
export function browserChord(key: string, inField: boolean): BrowserChord | null {
  if (key === 'Escape') return 'list';
  if (inField) return null;
  if (key === 'j' || key === 'ArrowDown') return 'down';
  if (key === 'k' || key === 'ArrowUp') return 'up';
  if (key === 'Enter') return 'open';
  if (key === 'a') return 'allow';
  if (key === 'd') return 'deny';
  return null;
}

/** Needs you first, then working, then the rest. Archived chats stay on the Mac. */
export function orderBrowserChats<T extends { status: string; archived?: boolean; updatedAt?: number }>(rows: readonly T[]): T[] {
  const rank = (status: string): number => (status === 'needs_you' ? 0 : status === 'working' ? 1 : status === 'error' ? 2 : 3);
  return rows.filter((row) => !row.archived).slice().sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
