import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission, Session } from '@idx/protocol/schemas';
import { Approval } from '../src/chat/Approval';
import { InboxV2 } from '../src/screens/InboxV2';
import { SettingsScreen } from '../src/screens/Settings';
import { useApp } from '../src/store';
import { statusWord } from '../src/ui';

// IDX-1164 (wave 3, lane K5): the iPhone app says the shared phone words. Render the Inbox, the approval card (low, medium, high), the chat header and Settings
// on shared fixtures; none of the words the phones must not say appears (except the one listed below), and the words that have a PHONE_WORDS key are the
// PHONE_WORDS ones. Then read the source: no screen holds a literal copy of a PHONE_WORDS value.
declare const require: (id: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const fs = require('node:fs') as { readdirSync(p: string, o: { recursive: true }): string[]; readFileSync(p: string, e: 'utf8'): string };
const path = require('node:path') as { join(...p: string[]): string };
const SRC = path.join(__dirname, '..', 'src');
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

/** Every string the screen draws. */
function visibleText(): string[] {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (typeof n === 'string') { out.push(n); return; }
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n && typeof n === 'object') walk((n as { children?: unknown }).children);
  };
  walk(screen.toJSON());
  return out;
}
/** `Not now` is on three surfaces' confirm sheets (shared string in PHONE_V2 and APPROVAL_FLOW); dropping it needs a replacement word the vocabulary does not name yet (open item, IDX-1164). */
const KNOWN_OPEN = new Set(['Not now']);
const dropped = (texts: string[]) => PHONE_WORDS.drop.filter((d) => !KNOWN_OPEN.has(d) && texts.some((t) => t === d || t.includes(d)));

const perm = (level: 'safe' | 'caution' | 'serious'): Permission =>
  ({ id: `p-${level}`, sessionId: 'a', tool: 'Bash', input: { command: 'pnpm -r test' }, title: 'Run the test suite?', ts: 1, risk: { level, reason: 'Reads files.' } } as unknown as Permission);
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: Date.now() - 1000, ...over } as unknown as Session);

describe('native words parity', () => {
  afterEach(async () => { await cleanup(); });

  it('Inbox: the section words are the shared ones and no dropped word shows', async () => {
    useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, homeAt: Date.now(), offlineSince: null, v2: true, tab: 'inbox', waiting: { a: perm('safe') }, inboxNote: null, route: { name: 'inbox' }, projects: [], snoozes: [],
      sessions: { a: session('a', { status: 'needs_you' }), r: session('r', { status: 'working' }), d: session('d'), e: session('e', { status: 'error' }) }, attention: [{ sessionId: 'a', projectId: 'p', kind: 'permission', since: 1 } as never, { sessionId: 'e', projectId: 'p', kind: 'error', since: 2 } as never] });
    await render(wrap(<InboxV2 />));
    await act(async () => { fireEvent(screen.getByTestId('needs-measure-a', { includeHiddenElements: true }), 'textLayout', { nativeEvent: { lines: [{ text: 'x' }] } }); });
    const texts = visibleText();
    expect(dropped(texts)).toEqual([]);
    expect(texts).toContain(PHONE_WORDS.buttons.allow);
    expect(texts).toContain(PHONE_WORDS.buttons.deny);
    expect(texts).toContain(PHONE_WORDS.buttons.later);
    expect(texts).toContain(PHONE_WORDS.groups.working);
  });

  for (const level of ['safe', 'caution', 'serious'] as const) {
    it(`approval card (${level}): Deny and Allow/Review are the shared words`, async () => {
      useApp.setState({ conn: 'online' });
      const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
      await render(wrap(<Approval p={perm(level)} sessionId="s" conn={conn} />));
      const texts = visibleText();
      expect(dropped(texts)).toEqual([]);
      expect(texts).toContain(PHONE_WORDS.buttons.deny);
      expect(texts).toContain(level === 'serious' ? PHONE_WORDS.buttons.review : PHONE_WORDS.buttons.allow);
    });
  }

  it('a failed chat says Failed (header and rows), not "Stopped with an error"', () => {
    expect(statusWord('error')).toBe(PHONE_WORDS.state.failed);
    expect(statusWord('needs_you')).toBeTruthy();
  });

  it('Settings shows no dropped word', async () => {
    useApp.setState({ conn: 'online', hosts: [], v2: true });
    const conn = { call: jest.fn(async (m: string) => (m === 'phone.alerts.get' ? { subscribed: true, enabled: true } : {})) } as unknown as Connection;
    await render(wrap(<SettingsScreen conn={conn} origin="https://mac.example" />));
    await screen.findByTestId('mac-status');
    expect(dropped(visibleText())).toEqual([]);
  });

  it('no screen holds a literal copy of a PHONE_WORDS word (they import it)', () => {
    const words = new Set<string>([...Object.values(PHONE_WORDS.state), ...Object.values(PHONE_WORDS.groups), ...Object.values(PHONE_WORDS.risk), ...Object.values(PHONE_WORDS.buttons)].map(String));
    const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/^(shots)\./.test(f));
    const hits: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
      for (const w of words) if (new RegExp(`(['"\`])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`).test(text)) hits.push(`${f}: "${w}"`);
    }
    expect(hits).toEqual([]);
  });
});
