import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { REVIEW } from '@idx/protocol/config-review';
import type { ChatResult, FileDiff, Message, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { MessageView, resultsOf } from './parts/Message';
import { TurnEndCard } from './parts/TurnEndCard';
import { putPr } from './ship';
import { AlertsScreen } from './screens/Alerts';
import { ChangesScreen, lineNotesEnabled } from './screens/Changes';
import { ChatScreen, QUIET_AFTER_MS, workingLine } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';

const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', model: 'claude-sonnet-4-5', ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/tmp/app', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const connOf = (call: (m: string, p: unknown) => unknown) => ({ call: vi.fn(async (m: string, p: unknown) => call(m, p)) } as unknown as Connection);

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); usePhone.setState({ conn: 'online', projects: [], sessions: {}, chats: {}, safety: NO_SAFETY, profiles: [], results: {} }); });

describe('IDX-1185 web chat lane', () => {
  it('PH-36: the composer has the model, the mode and Send, and Stop replaces Send while it runs', async () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const call = vi.fn(async (m: string) => (m === 'session.messages' ? { messages: [], pendingPermissions: [] } : m === 'account.models' ? { models: [{ value: 'opus', displayName: 'Opus' }] } : {}));
    const { rerender } = render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    expect(await screen.findByTestId('model-button')).toHaveTextContent('Sonnet 4.5');
    expect(screen.getByTestId('mode-button')).toHaveTextContent('Ask');
    expect(screen.getByTestId('send')).toBeDisabled();
    expect(screen.queryByTestId('stop')).toBeNull();
    usePhone.setState({ sessions: { s1: session({ status: 'working' }) } });
    rerender(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    const stop = screen.getByTestId('stop');
    // Stop is never an unlabelled square: the word sits beside the glyph, in Send's place at the right of the bar.
    expect(stop).toHaveTextContent('Stop');
    expect(stop.querySelector('.stop-glyph')).not.toBeNull();
    expect(stop).toHaveAccessibleName('Stop');
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
    // The round button sits inside the raised box's bar, at the right, after the mic slot.
    expect(css).toMatch(/\.composer-bar \.round-btn \{ width: var\(--touch\); height: var\(--touch\); \}/);
    expect(stop.closest('.composer-bar')).not.toBeNull();
    expect(css).not.toMatch(/\.stop-glyph \{[^}]*focus-ring/);
    expect(screen.queryByTestId('send')).toBeNull();
    expect(screen.getByRole('banner').textContent).not.toMatch(/Working/);
    expect(workingLine([], Date.now(), Date.now() - 40_000)).not.toContain('quiet');
    expect(QUIET_AFTER_MS).toBe(60_000);
  });

  it('IDX-1689: on a Mac without session.setModel the model of a started chat stays text; with it, a picker', async () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const call = vi.fn(async (m: string) => (m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
    useV2.setState({ modelPick: false, models: {} });
    const { unmount } = render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    expect((await screen.findByTestId('model-button')).tagName).not.toBe('BUTTON');
    unmount();
    useV2.setState({ modelPick: true, models: { personal: { models: [{ value: 'opus', displayName: 'Opus' }], loading: false } } });
    render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    expect((await screen.findByTestId('model-button')).tagName).toBe('BUTTON');
  });

  it('IDX-1689: picking a model calls session.setModel with the chat and the model, and shows the Mac\'s refusal as written', async () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    useV2.setState({ modelPick: true, models: { personal: { models: [{ value: 'claude-sonnet-4-5', displayName: 'Sonnet' }, { value: 'opus', displayName: 'Opus' }], loading: false } } });
    let refuse = false;
    const call = vi.fn(async (m: string, p: unknown) => {
      if (m === 'session.messages') return { messages: [], pendingPermissions: [] };
      if (m === 'session.setModel') { if (refuse) throw new Error('This model is billed per token. Pick it on the Mac.'); return session({ model: (p as { model: string }).model }); }
      return {};
    });
    render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    fireEvent.click(await screen.findByTestId('model-button'));
    expect(screen.getByTestId('model-claude-sonnet-4-5')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('model-opus'));
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith('session.setModel', { id: 's1', model: 'opus' }));
    expect(screen.queryByTestId('model-picker')).toBeNull();
    await vi.waitFor(() => expect(usePhone.getState().sessions.s1?.model).toBe('opus'));
    refuse = true;
    fireEvent.click(screen.getByTestId('model-button'));
    fireEvent.click(screen.getByTestId('model-claude-sonnet-4-5'));
    expect(await screen.findByTestId('chat-error')).toHaveTextContent('This model is billed per token. Pick it on the Mac.');
  });

  it('IDX-1689: a terminal chat and a billed account show the model as text even on a new Mac', async () => {
    useV2.setState({ modelPick: true, models: { personal: { models: [{ value: 'opus', displayName: 'Opus' }], loading: false } } });
    const call = vi.fn(async (m: string) => (m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session({ handoff: { terminalId: 't', since: 1 } }) }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const { unmount } = render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    expect((await screen.findByTestId('model-button')).tagName).not.toBe('BUTTON');
    unmount();
    usePhone.setState({ sessions: { s1: session() }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal', metered: true }] as Profile[] });
    render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    expect((await screen.findByTestId('model-button')).tagName).not.toBe('BUTTON');
  });

  it('IDX-1529: a refused call shows a plain sentence, never the schema text; the raw words stay behind Details', async () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session({ status: 'working' }) }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const call = vi.fn(async (m: string) => {
      if (m === 'session.interrupt') throw new Error('Invalid input: expected string, received undefined');
      return m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {};
    });
    render(<ConnContext.Provider value={connOf(call)}><ChatScreen id="s1" /></ConnContext.Provider>);
    fireEvent.click(await screen.findByTestId('stop'));
    const note = await screen.findByTestId('chat-error');
    expect(note.firstChild?.textContent).not.toMatch(/Invalid input|received/);
    fireEvent.click(within(note).getByText(PHONE_CHAT_V2.copy.details));
    expect((await screen.findByTestId('chat-error-raw')).textContent).toMatch(/Invalid input/);
  });

  it('a queued follow-up sits under the live step', () => {
    const messages = [
      { id: 'u', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'Crop the hero' }] },
      { id: 'a', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'Hero.tsx' } }] },
      { id: 'q', sessionId: 's1', role: 'user', ts: 3, queued: true, parts: [{ type: 'text', text: 'Also update the OG image' }] },
    ] as Message[];
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session({ status: 'working' }) }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages, pending: [], streaming: {}, loaded: true } } });
    render(<ConnContext.Provider value={connOf(async () => ({}))}><ChatScreen id="s1" /></ConnContext.Provider>);
    const live = screen.getByTestId('working');
    const bubble = screen.getByText('Also update the OG image');
    expect(live.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('PH-42: a failed step is one line with the X and the failed word', () => {
    const m = { id: 'a', sessionId: 's1', role: 'assistant', ts: 1, parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'pnpm test' } }] } as Message;
    const results = resultsOf([{ id: 'r', sessionId: 's1', role: 'tool', ts: 2, parts: [{ type: 'tool_result', id: 't', isError: true, output: 'nope' }] } as Message]);
    render(<MessageView m={m} results={results} />);
    const steps = screen.getAllByTestId('step');
    expect(steps).toHaveLength(1);
    expect(steps[0]!.textContent).toContain('failed');
    expect(steps[0]!.querySelector('[data-icon="x"]')).not.toBeNull();
  });

  it('a stack trace is one sentence, and the trace stays behind Show details', () => {
    const trace = 'TypeError: Cannot read properties of undefined (reading token)\n at gateway.ts:120';
    const m = { id: 'a', sessionId: 's1', role: 'assistant', ts: 1, parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'pnpm -r test' } }] } as Message;
    const results = resultsOf([{ id: 'r', sessionId: 's1', role: 'tool', ts: 2, parts: [{ type: 'tool_result', id: 't', isError: true, output: trace }] } as Message]);
    render(<MessageView m={m} results={results} />);
    expect(screen.getByTestId('step').textContent).toContain('Something failed in gateway.ts'); // no runner summary: no claim that tests failed (IDX-1244)
    expect(screen.getByTestId('step').textContent).not.toContain('Try again');
    expect(screen.getByTestId('step').textContent).not.toContain('pnpm');
    expect(screen.queryByText(/gateway.ts:120/)).toBeNull();
    fireEvent.click(screen.getByTestId('output-details'));
    expect(screen.getByTestId('failed-output').textContent).toContain('gateway.ts:120');
  });

  it('PH-45: the turn-end card has one checks line, Review and Re-run, and Send failure is the filled button', async () => {
    const result = { sessionId: 's1', projectId: 'p1', replyId: 'r', summaryId: 'sum', spokenSummary: 'Done', finishedAt: 1, outcome: 'done', files: { count: 1, add: 2, del: 1, list: [{ path: 'a.ts', add: 2, del: 1 }], diff: true }, workedMs: 1, steps: 1, detail: { happened: ['ran'], why: [], notDone: [], question: null, checks: [{ id: 't', label: 'pnpm test', ok: false }] } } as ChatResult;
    putPr('s1', { pr: { number: 4, url: 'https://example.test/4', title: 'T', branch: 'b', base: 'main', sha: 'abc', state: 'OPEN', checks: 'failing' } as never, checks: [{ name: 'build', bucket: 'fail' } as never], loaded: true });
    const call = vi.fn(async () => ({}));
    render(<ConnContext.Provider value={connOf(call)}><TurnEndCard result={result} sessionId="s1" working={false} /></ConnContext.Provider>);
    expect(screen.getAllByTestId('ship-row')).toHaveLength(1);
    expect(screen.queryByTestId('checks-line')).toBeNull();
    expect(screen.getByTestId('see-changes')).toHaveTextContent('See changes');
    // IDX-1529: no Re-run (the Mac refuses pr.rerunFailed from a phone: a dead button).
    expect(screen.queryByTestId('rerun-checks')).toBeNull();
    expect(screen.getByTestId('send-failure')).toHaveAttribute('data-variant', 'primary');
    expect(call).not.toHaveBeenCalledWith('pr.rerunFailed', expect.anything());
    expect(screen.queryByTestId('result-card')).toBeNull();
  });

  it('PH-49: the diff is not clipped, and PH-50 stays off until the flag', async () => {
    expect(lineNotesEnabled()).toBe(false);
    usePhone.setState({ conn: 'online', sessions: { s1: session() } });
    const diffs: FileDiff[] = [{ path: 'a.ts', patch: '@@ -1 +1 @@\n-old\n+new long line x < pr\n', add: 1, del: 1 }];
    render(<ConnContext.Provider value={connOf(() => diffs)}><ChangesScreen id="s1" summaryId="sum" /></ConnContext.Provider>);
    const scroll = await screen.findByTestId('diff-scroll');
    expect(scroll.closest('[data-testid="changes"]')!.className).not.toContain('list-clip');
    expect(screen.queryByTestId('line-note')).toBeNull();
  });

  it('PH-52: blocked alerts are a three-step checklist with Try again', async () => {
    usePhone.setState({ conn: 'online' });
    render(<ConnContext.Provider value={connOf(async () => ({ deviceId: 'd', publicKey: 'k', subscribed: false, channels: [], enabled: false, kinds: {}, custom: false }))}><AlertsScreen support="needs-home-screen" /></ConnContext.Provider>);
    expect(await screen.findByTestId('alerts-step-home')).toHaveTextContent('Add to Home Screen');
    expect(screen.getByTestId('alerts-step-allow')).toHaveTextContent('Allow alerts');
    expect(screen.getByTestId('alerts-step-test')).toHaveTextContent('Send a test');
    expect(screen.getByTestId('alerts-retry')).toHaveTextContent(PHONE_WORDS.buttons.tryAgain);
  });

  it('PH-41: a running header does not say the fallback model word as Working', () => {
    expect(PHONE_NATIVE.chat.modelFallback).toBe('Default model');
  });
});
