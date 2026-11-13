import type { BrowserLoadErrorKind } from '@idx/protocol/config';
import type { BrowserState, BrowserTab } from '../src/host/preload';
import type { FileDiff } from '../src/host/rpc';
import type { TerminalTab } from '../src/store/store';
import { file } from '../src/test/reviewHost';
import { BROWSER_ERROR, isBrowserScene, type LabScene } from './scenes';

const GIT = { repo: true, branch: 'dev', copy: true, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 1, lastCommit: null };

/** The same files for every scope. The turn card lists them so This turn actually loads. */
export function diffFiles(scene: LabScene): FileDiff[] | null {
  if (scene === 'changes-few') return [
    file('src/theme.ts', { status: 'modified', add: 2, del: 1 }),
    file('README.md', { status: 'added', add: 6, del: 0 }),
  ];
  if (scene === 'changes-many') {
    return Array.from({ length: 12 }, (_, i) => file(`src/part-${String(i + 1).padStart(2, '0')}.ts`, {
      status: i === 0 ? 'added' : 'modified', add: i === 0 ? 4 : 1, del: i === 0 ? 0 : 1,
    }));
  }
  if (scene === 'changes-binary') return [file('assets/logo.png', { kind: 'binary', patch: '', add: 0, del: 0, size: 24576, status: 'modified' })];
  if (scene === 'changes-renamed') return [file('src/look/theme.ts', { status: 'renamed', oldPath: 'src/theme.ts', add: 4, del: 1 })];
  if (scene === 'changes-conflict') return [file('src/theme.ts', { status: 'modified' })];
  return null;
}

export const gitStatus = GIT;

export function labTerminals(scene: LabScene): TerminalTab[] | null {
  if (scene !== 'terminal-tabs' && scene !== 'terminal-menu' && scene !== 'terminal-confirm') return null;
  return [
    { id: 'term-1' },
    { id: 'term-2' },
    { id: 'term-3', launch: { type: 'command', file: 'claude', args: [] } },
  ];
}

function tab(over: Partial<BrowserTab> & Pick<BrowserTab, 'id' | 'title' | 'url'>): BrowserTab {
  return {
    active: false, isLoading: false, canGoBack: false, canGoForward: false,
    favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0,
    find: null, poppedWindowId: null, error: null, loadedAt: 1_700_000_000_000, ...over,
  };
}

const ERROR_URL: Record<BrowserLoadErrorKind, { url: string; code: number | null; detail: string }> = {
  dns: { url: 'https://notes.example/', code: -105, detail: 'ERR_NAME_NOT_RESOLVED' },
  refused: { url: 'http://127.0.0.1:9/', code: -102, detail: 'ERR_CONNECTION_REFUSED' },
  timeout: { url: 'https://slow.example/', code: -7, detail: 'ERR_TIMED_OUT' },
  offline: { url: 'https://offline.example/', code: -106, detail: 'ERR_INTERNET_DISCONNECTED' },
  cert: { url: 'https://self-signed.example/', code: -200, detail: 'ERR_CERT_AUTHORITY_INVALID' },
  notFound: { url: 'file:///tmp/idx-lab/repo/gone.html', code: -6, detail: 'ERR_FILE_NOT_FOUND' },
  blocked: { url: 'https://blocked.example/', code: null, detail: '' },
  unsupported: { url: 'https://example.com/build.dmg', code: -300, detail: '' },
  blank: { url: 'https://empty.example/', code: null, detail: '' },
  other: { url: 'https://example.com/odd', code: -501, detail: 'ERR_INSECURE_RESPONSE' },
};

function browserTabs(kind: BrowserLoadErrorKind | null): BrowserState {
  if (kind) {
    const spec = ERROR_URL[kind];
    return {
      tabs: [
        tab({ id: 'err', title: spec.detail || kind, url: spec.url, active: true, error: { kind, url: spec.url, code: spec.code, detail: spec.detail } }),
        tab({ id: 'idle', title: 'Notes', url: 'https://notes.example/home' }),
      ],
      canGoBack: false, canGoForward: false, loading: false, recent: [],
    };
  }
  return {
    tabs: [
      tab({ id: 'docs', title: 'Docs', url: 'https://docs.example/start', active: true, canGoBack: true }),
      tab({ id: 'app', title: 'Repo', url: 'http://localhost:5173/' }),
      tab({ id: 'pr', title: 'Pull request', url: 'https://github.com/emberyard/idx/pull/1' }),
    ],
    canGoBack: true, canGoForward: false, loading: false, recent: ['https://docs.example/start'],
  };
}

/** Seeded browser tabs. Null leaves the capture preload's empty bridge. */
export function browserFor(scene: LabScene): BrowserState | null {
  if (!isBrowserScene(scene)) return null;
  return browserTabs(BROWSER_ERROR[scene] ?? null);
}
