import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ACP_TURN, INTERRUPT } from '@idx/protocol/config';
import type { Message, Project, Session } from '@idx/protocol/schemas';
import '@idx/tokens/tokens.css';
import './styles.css';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';
import { applyTheme, type ThemeChoice } from './v2';

/**
 * Screenshot harness for the real phone web chat. It does not open a socket.
 * `capture.html?theme=dark|light` paints one stopped turn with a picture the CLI did not take.
 */
const q = new URLSearchParams(location.search);
const theme: ThemeChoice = q.get('theme') === 'light' ? 'light' : q.get('theme') === 'dark' ? 'dark' : 'system';
applyTheme(theme);
document.documentElement.dataset.conn = 'online';

const now = Date.now();
const project = { id: 'p1', name: 'billing-api', path: '/work/billing-api', kind: 'folder', archived: false, pinned: false, lastOpenedAt: now } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Stop the invoice pass', status: 'idle', permissionMode: 'ask', createdAt: now - 86_000_000, updatedAt: now - 120_000, lastEventAt: now - 90_000, pinned: false, archived: false } as unknown as Session;
const messages: Message[] = [
  { id: 'u1', sessionId: 's1', role: 'user', ts: now - 80_000, parts: [
    { type: 'text', text: 'Look at this invoice shot.' },
    { type: 'image', path: '/tmp/invoice-shot.png' },
    { type: 'notice', kind: 'info', tone: 'warning', title: ACP_TURN.imagesLeftOutOne },
  ] } as Message,
  { id: 'a1', sessionId: 's1', role: 'assistant', ts: now - 70_000, parts: [{ type: 'text', text: 'I started on the rounding, then you stopped the reply.' }] } as Message,
  { id: 'stopped:1', sessionId: 's1', role: 'system', ts: now - 60_000, parts: [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }] } as Message,
];

usePhone.setState({
  conn: 'online', projects: [project], sessions: { s1: session }, attention: [], snoozes: [], profiles: [],
  chats: { s1: { messages, pending: [], streaming: {}, loaded: true } },
  safety: NO_SAFETY, results: { s1: null }, catchUp: [], loadedAt: now, loadFailed: null, fromCache: false, lastOnlineAt: now, waiting: {},
});

const conn = {
  call: async (method: string) => {
    if (method === 'session.messages') return { messages, pendingPermissions: [] };
    if (method === 'safety.get') return NO_SAFETY;
    return null;
  },
  retryNow() { /* capture does not reconnect */ },
} as unknown as Connection;

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider></StrictMode>);
