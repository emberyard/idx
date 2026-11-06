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
    send: 'Send',
    placeholder: 'Message',
    allow: 'Allow',
    deny: 'Deny',
    off: 'Browser chat is off. Turn it on in Settings, under Labs.',
    needsPair: 'Pair this browser from Settings on your Mac first.',
    unavailable: 'Browser chat is not available.',
  },
} as const;
