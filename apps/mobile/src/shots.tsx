import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ChatResult, Profile, Project, Session } from '@idx/protocol/schemas';
import { NewChatScreen } from './screens/NewChat';
import { ResultDetailScreen } from './screens/ResultDetail';
import { InboxScreen } from './screens/Inbox';
import { useApp } from './store';
import type { Connection } from '@idx/phone-core';

/**
 * Layout check only. Compiled in when EXPO_PUBLIC_PHONE_SHOTS=1 (a local simulator build). A normal build never enters this.
 * `idx://shot/new|result|inbox` switches the screen so simctl can open each one.
 */
const project = { id: 'p', name: 'idx', path: '/work/idx', kind: 'folder', createdAt: 1, lastOpenedAt: 9, pinned: true, archived: false } as unknown as Project;
const profile = { id: 'acct', provider: 'claude', label: 'Personal', metered: false } as unknown as Profile;
const session = { id: 's', projectId: 'p', kind: 'claude', title: 'Hero image crop', status: 'idle', archived: false, lastEventAt: Date.now() } as unknown as Session;
const result: ChatResult = {
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Fixed the crop.', finishedAt: Date.now(), outcome: 'done',
  files: { count: 1, add: 8, del: 2, list: [{ path: 'src/Hero.tsx', add: 8, del: 2 }], diff: true }, workedMs: 14000, steps: 3,
  detail: {
    happened: ['The hero crop now keeps faces inside the frame on a phone.'],
    why: ['The old crop was centred, so faces were cut off.'],
    notDone: ['The OG image still uses the old crop.'],
    question: 'Change the OG image too?',
    checks: [{ id: 'build', label: 'Build', ok: true }],
  },
};
const conn = {
  call: async (method: string) => {
    if (method === 'session.result') return result;
    if (method === 'account.models') return { models: [{ value: 'opus', displayName: 'Opus' }], source: 'cli' };
    return { models: [] };
  },
} as unknown as Connection;

function which(url: string | null): 'new' | 'result' | 'inbox' {
  if (url?.includes('result')) return 'result';
  if (url?.includes('inbox')) return 'inbox';
  return 'new';
}

export function ShotApp() {
  const [screen, setScreen] = useState<'new' | 'result' | 'inbox'>('new');
  useEffect(() => {
    useApp.setState({
      hosts: [{ origin: 'http://shot.local', deviceId: 'd', token: 'ab'.repeat(32), label: 'Mac', pairedAt: 1 }],
      conn: 'online', homeLoaded: true, projects: [project], profiles: [profile],
      sessions: { s: session }, attention: [], snoozes: [],
      usage: { enabled: true, accounts: [{ label: 'Claude', provider: 'claude', windows: [{ id: 'five_hour', percent: 42 }] }] },
      compat: { source: 'hello', hostVersion: '0.1.63', protocol: { current: 1, min: 1 }, features: new Set(['results.v1']), phoneMin: null, phoneLatest: null, verdict: 'ok' },
    });
    const sub = Linking.addEventListener('url', ({ url }) => setScreen(which(url)));
    void Linking.getInitialURL().then((url) => { if (url) setScreen(which(url)); });
    return () => sub.remove();
  }, []);
  const body = screen === 'result' ? <ResultDetailScreen conn={conn} id="s" /> : screen === 'inbox' ? <InboxScreen /> : <NewChatScreen conn={conn} />;
  return <SafeAreaProvider>{body}</SafeAreaProvider>;
}
