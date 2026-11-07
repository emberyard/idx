import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { DB_RECOVERY, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { useEffect } from 'react';
import { setPreloadForTests, type IdxPreload } from '../src/host/preload';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { RecoveryScreen } from '../src/startfailure/RecoveryScreen';
import { SettingsNav } from '../src/settings/SettingsNav';
import { SettingsView } from '../src/settings/SettingsView';
import { ToastViewport } from '../src/ui';
import { initTheme } from '../src/theme/theme';
import '../src/styles.css';

const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
document.documentElement.dataset.theme = theme;
localStorage.setItem('idx.theme', theme);

const backup = (n: number, over: Record<string, unknown> = {}) => ({
  name: `idx-2026110${n}T120000000Z-daily-v24.db`,
  bytes: 1_500_000 * n,
  createdAt: Date.now() - n * 3_600_000,
  reason: 'daily' as const,
  schema: 24,
  usable: true,
  ...over,
});

const status = {
  dir: '/tmp/idx-1001/backups',
  keep: 7, keepDefault: 7, keepMin: 1, keepMax: 60,
  shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365,
  backups: [
    backup(1),
    backup(5, { reason: 'maintenance', schema: 24 }),
    backup(20, { reason: 'pre-migration', schema: 23, name: 'idx-20261001T120000000Z-pre-migration-v23.db' }),
    backup(8, { usable: false, name: 'idx-20261020T120000000Z-daily-v24.db' }),
    backup(2, { schema: 99, name: 'idx-20261102T120000000Z-daily-v99.db' }),
  ],
  asides: 1,
  dbBytes: 48_000_000,
  appSchema: 24,
  maintenance: { at: Date.now() - 2 * 24 * 3_600_000, messages: 3, permissions: 1, compact: false },
};

const phone = {
  enabled: true,
  lan: true,
  listening: 'lan',
  port: 4732,
  lanUrls: ['http://192.168.1.20:4732'],
  tailscale: { installed: true, running: true, dnsName: 'mac.tail.ts.net', serving: false, serveCommand: 'tailscale serve 4732' },
  devices: [],
  pairingLocked: false,
  alerts: { permission: true, question: true, done: false, error: true },
};

const preload = {
  windowId: 'w1', windowKind: 'project', productName: PRODUCT_NAME, appVersion: '0.1.78',
  hostReady: true, hostPort: 1, hostToken: null,
  dataPlan: async () => ({
    productName: PRODUCT_NAME,
    paths: [{ path: '/tmp/idx-1001', label: 'Data folder', exists: true }],
    keychain: { service: 'idx', account: 'idx' },
  }),
  revealInFinder: async () => {},
  openExternal: async () => {},
  removeAllData: async () => ({ ok: true as const }),
  recovery: { current: null, onChange: () => () => {}, run: async () => ({ ok: true as const }) },
} as unknown as IdxPreload;
setPreloadForTests(preload);
initTheme();

const scene = q.get('scene') ?? 'data';
const client = createFakeHost({
  'db.status': () => status,
  'phone.status': () => phone,
  'phone.startPairing': () => ({ code: 'ABCD2345', url: 'http://192.168.1.20:4732', qr: Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => ((x * 3 + y * 5) % 4) !== 0)), expiresAt: Date.now() + 120_000 }),
});

function PhoneKick() {
  useEffect(() => {
    const id = window.setInterval(() => {
      const b = document.querySelector('[data-testid=phone-pair-lan]') as HTMLButtonElement | null;
      if (b && !b.disabled) { b.click(); window.clearInterval(id); }
    }, 200);
    return () => window.clearInterval(id);
  }, []);
  return null;
}

function Shell({ section }: { section: 'data' | 'phone' }) {
  const store = createIdxStore('w1', { view: 'settings', settingsSection: section });
  return (
    <IdxProvider store={store} client={client}>
      <div className="flex h-full bg-background text-foreground">
        <div className="w-56 shrink-0"><SettingsNav /></div>
        <main className="min-w-0 flex-1 overflow-auto p-6"><SettingsView /></main>
      </div>
      {section === 'phone' ? <PhoneKick /> : null}
      <ToastViewport />
    </IdxProvider>
  );
}

const report: RecoveryReport = {
  kind: 'corrupt',
  detail: 'integrity_check: page 7 broken',
  dataDir: '/tmp/idx-1001',
  file: '/tmp/idx-1001/idx.db',
  bytes: 48_000_000,
  schema: 24,
  appSchema: 24,
  at: Date.now(),
  appVersion: '0.1.78',
  backups: status.backups,
};

const root = document.getElementById('root');
if (!root) throw new Error('missing root');
createRoot(root).render(
  <StrictMode>
    {scene === 'recovery' ? <RecoveryScreen report={report} /> : null}
    {scene === 'data' ? <Shell section="data" /> : null}
    {scene === 'phone' ? <Shell section="phone" /> : null}
  </StrictMode>,
);

void DB_RECOVERY;
