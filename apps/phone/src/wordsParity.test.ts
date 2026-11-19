import { act, cleanup, render } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { PermissionCard } from './parts/PermissionCard';
import { Home } from './screens/Home';
import { SettingsScreen } from './screens/Settings';
import { NO_SAFETY, usePhone } from './store';

// IDX-1164 (K4): the phone vocabulary lives once, in PHONE_WORDS (`@idx/protocol/config-phone-words`). The phone web app reads its state words, group headings, risk levels
// and button words from it, so the web app and the iPhone app can never say "Failed" in one place and "Stopped with an error" in another.
//   1. what is rendered (Inbox with three waiting requests, the approval card at low / medium / high risk, a failed chat row, Settings) uses those words;
//   2. none of the dropped words is rendered;
//   3. the source has no literal copy of a PHONE_WORDS value, and none of the dropped words, outside the config imports.
const HERE = dirname(fileURLToPath(import.meta.url));
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: Date.now() - 60_000, pinned: false, archived: false, ...over } as Session);
const perm = (id: string, level: 'safe' | 'caution' | 'serious'): Permission =>
  ({ id: `r-${id}`, sessionId: id, tool: 'Bash', ts: 1, input: { command: 'git status' }, risk: { level, reason: 'because' }, allowAlways: true } as unknown as Permission);
const text = () => document.body.textContent ?? '';

afterEach(() => { cleanup(); window.location.hash = ''; usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, sessions: {}, attention: [] }); });

describe('rendered words come from PHONE_WORDS', () => {
  it('the approval card says Deny, Allow, Review and the three risk levels from the shared words', () => {
    usePhone.setState({ conn: 'online' });
    for (const [level, word, primary] of [['safe', PHONE_WORDS.risk.safe, PHONE_WORDS.buttons.allow], ['caution', PHONE_WORDS.risk.caution, PHONE_WORDS.buttons.allow], ['serious', PHONE_WORDS.risk.serious, PHONE_WORDS.buttons.review]] as const) {
      const { unmount } = render(createElement(ConnContext.Provider, { value: conn }, createElement(PermissionCard, { sessionId: 's1', p: perm('s1', level) })));
      const t = text();
      expect(t, level).toContain(word);
      expect(t, level).toContain(PHONE_WORDS.buttons.deny);
      expect(document.querySelector('[data-testid="deny"]')!.textContent).toBe(PHONE_WORDS.buttons.deny);
      expect((document.querySelector('[data-testid="allow"], [data-testid="review"]'))!.textContent).toBe(primary);
      unmount();
    }
  });

  it('the Inbox with three waiting chats names the group and each request with the shared words, and a failed chat says Stopped', () => {
    const ids = ['a', 'b', 'c', 'd'];
    usePhone.setState({
      conn: 'online', loadedAt: Date.now(), fromCache: false, loadFailed: null, projects: [project], profiles: [],
      sessions: Object.fromEntries(ids.map((i) => [i, session(i, { status: i === 'd' ? 'error' : 'needs_you' })])),
      attention: ids.map((i) => ({ sessionId: i, projectId: 'p1', kind: i === 'd' ? 'error' : 'permission', since: Date.now() - 120_000, summary: 'Run it' })) as never,
      waiting: { a: perm('a', 'safe'), b: perm('b', 'caution'), c: perm('c', 'serious') },
    });
    render(createElement(ConnContext.Provider, { value: conn }, createElement(Home)));
    const t = text();
    expect(t).toContain(PHONE_WORDS.groups.needs);
    for (const w of [PHONE_WORDS.risk.safe, PHONE_WORDS.risk.caution, PHONE_WORDS.risk.serious, PHONE_WORDS.state.failed, PHONE_WORDS.buttons.deny, PHONE_WORDS.buttons.review, PHONE_WORDS.buttons.allow]) expect(t, w).toContain(w);
    expect(t).not.toContain(PHONE_WORDS.buttons.later);
    for (const dropped of PHONE_WORDS.drop) expect(t, `dropped word "${dropped}" is rendered`).not.toContain(dropped);
  });

  it('a running chat is under the shared group word, not "Running"', () => {
    usePhone.setState({
      conn: 'online', loadedAt: Date.now(), fromCache: false, loadFailed: null, projects: [project], profiles: [],
      sessions: { a: session('a', { status: 'working' }), b: session('b', { status: 'working' }) },
      attention: [{ sessionId: 'a', projectId: 'p1', kind: 'running', since: Date.now() - 5000, summary: '' }, { sessionId: 'b', projectId: 'p1', kind: 'running', since: Date.now() - 5000, summary: '' }] as never,
    });
    render(createElement(ConnContext.Provider, { value: conn }, createElement(Home)));
    expect(text()).toContain(PHONE_WORDS.groups.working);
    expect(text()).not.toContain('Running');
  });

  it('Settings renders none of the dropped words', () => {
    usePhone.setState({ conn: 'online' });
    render(createElement(ConnContext.Provider, { value: conn }, createElement(SettingsScreen)));
    for (const dropped of PHONE_WORDS.drop) expect(text(), dropped).not.toContain(dropped);
  });
  it('act is available to the fixtures', async () => { await act(async () => undefined); });
});

describe('the source holds no literal copy of a PHONE_WORDS value', () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) { if (n !== 'kit') walk(p); } else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p); } };
  walk(HERE);
  const values = [...new Set([...Object.values(PHONE_WORDS.state), ...Object.values(PHONE_WORDS.groups), ...Object.values(PHONE_WORDS.risk), ...Object.values(PHONE_WORDS.buttons), ...PHONE_WORDS.drop])];
  const literal = (v: string) => new RegExp(`(['"\`])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1|>\\s*${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*<`);
  for (const file of files) {
    it(`${file.slice(HERE.length + 1)} has no literal PHONE_WORDS word`, () => {
      const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const v of values) expect(literal(v).test(src), `"${v}" is written out: read it from PHONE_WORDS`).toBe(false);
    });
  }
});
