import { AGY_CHAT, CHAT_OPTIONS, CHAT_SETTINGS, CLI_FEATURES, MODELS, AGY_MODES } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionHeader } from '../chat/SessionHeader';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

/** ticket 504: the Chat settings chip lists every setting with its value (or the reason it is dimmed) and changes it in place. */
const CLAUDE_LIST = [
  { value: MODELS.defaultAlias, displayName: 'Default', description: 'Recommended', isDefault: true, supportsEffort: true, effortLevels: ['low', 'medium', 'high'], supportsFastMode: true },
];
const GROK_LIST = [
  { value: 'grok-4.7-build', displayName: 'Grok 4.7', description: "SpaceXAI's latest frontier model", supportsEffort: true, effortLevels: ['low', 'high'], cliDefault: true },
  { value: 'grok-4.7-build-fast', displayName: 'Grok 4.7 Fast', description: 'Fast variant. 2x the price.', supportsEffort: true, effortLevels: ['low', 'high'] },
];
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
  makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
];
const LISTS: Record<string, unknown[]> = { personal: CLAUDE_LIST, grok: GROK_LIST, cur: [], gem: [] };
const KIND = { personal: 'claude', grok: 'grok', cur: 'cursor', gem: 'gemini' } as const;
const host = (profileId: string, extra: Record<string, unknown> = {}) => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': () => LISTS[profileId] ?? [],
  'session.chatOptionsInfo': () => ({ outputStyle: 'default', availableOutputStyles: ['default', 'Explanatory'], fastModeState: 'off' }),
  ...extra,
} as never);
function state(profileId: keyof typeof KIND, phase: 'draft' | 'started', model: string, extra: Record<string, unknown> = {}) {
  return {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles,
    activeSessionByProject: { p1: phase === 'started' ? 's1' : null },
    sessions: phase === 'started' ? { s1: makeSession({ id: 's1', projectId: 'p1', kind: KIND[profileId], profileId, model }) } : {},
    live: phase === 'started' ? { s1: true as const } : {},
    draft: { model, mode: 'ask' as const, profileId }, ...extra,
  };
}
const open = async (user: { click: (e: Element) => Promise<void> }) => {
  await user.click(await screen.findByTestId('chat-settings-chip'));
  return screen.getByTestId('chat-settings-popover');
};
const row = (id: string) => within(screen.getByTestId('chat-settings-popover')).getByTestId(`chat-setting-${id}`);
afterEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('ticket 504: Chat settings', () => {
  it('the chip sits in the message box, so the panel hangs from it', async () => {
    renderWithIdx(<Composer />, { client: host('personal'), state: state('personal', 'started', MODELS.defaultAlias) });
    const chip = await screen.findByTestId('chat-settings-chip');
    expect(chip.closest('[data-composer-palette]')).toBeNull();
    expect(chip.closest('[data-pickers]')).not.toBeNull();
  });

  it('Claude chat: every setting is listed with its value, the CLI is fixed, the foot names what applies from the next reply', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host('personal'), state: state('personal', 'started', MODELS.defaultAlias) });
    await open(user);
    for (const id of ['cli', 'account', 'model', 'effort', 'mode', 'remember', 'fast', 'style', 'context']) expect(row(id)).toBeInTheDocument();
    expect(row('cli')).toHaveTextContent('Claude');
    expect(row('cli')).toHaveTextContent(CHAT_SETTINGS.fixed);
    expect(row('effort')).toHaveTextContent(CHAT_OPTIONS.effortDefault);
    expect(row('fast')).toHaveTextContent(CHAT_SETTINGS.off);
    await waitFor(() => expect(row('style')).toHaveTextContent('Default'));
    expect(row('context')).toHaveAttribute('data-dimmed');
    expect(row('context')).toHaveTextContent(CLI_FEATURES.contextWaiting);
    expect(screen.getByTestId('chat-settings-foot')).toHaveTextContent(CHAT_SETTINGS.footStarted);
  });

  it('changes effort and fast mode in place, and tells the host', async () => {
    const client = host('personal', { 'session.setChatOptions': (p: { sessionId: string; effort?: string; fastMode?: boolean }) => makeSession({ id: p.sessionId, projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, chatOptions: { ...(p.effort ? { effort: p.effort as 'high' } : {}), ...(p.fastMode ? { fastMode: true } : {}) } }) });
    const { user } = renderWithIdx(<Composer />, { client, state: state('personal', 'started', MODELS.defaultAlias) });
    await open(user);
    await user.click(within(row('effort')).getByRole('button'));
    await user.click(screen.getByRole('radio', { name: /^High/ }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.setChatOptions').map((c) => c.params)).toContainEqual({ sessionId: 's1', effort: 'high' }));
    await user.click(within(row('fast')).getByRole('button'));
    await user.click(screen.getByRole('radio', { name: CHAT_SETTINGS.on }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.setChatOptions').map((c) => c.params)).toContainEqual({ sessionId: 's1', fastMode: true }));
  });

  it('draft: the foot says the CLI is fixed once the first message is sent, and the CLI row is not marked fixed', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host('personal'), state: state('personal', 'draft', MODELS.defaultAlias) });
    await open(user);
    expect(screen.getByTestId('chat-settings-foot')).toHaveTextContent(CHAT_SETTINGS.footDraft);
    expect(row('cli')).not.toHaveTextContent(CHAT_SETTINGS.fixed);
    expect(row('style')).toHaveAttribute('data-dimmed'); // the styles are asked once the chat runs
  });

  it('Grok: the model row quotes the CLI\'s own description; fast mode and styles are dimmed with the reason', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host('grok'), state: state('grok', 'started', 'grok-4.7-build-fast') });
    await open(user);
    await waitFor(() => expect(row('model')).toHaveTextContent('Grok 4.7 Fast'));
    expect(row('model')).toHaveTextContent('Fast variant. 2x the price.');
    expect(row('fast')).toHaveAttribute('data-dimmed');
    expect(row('fast')).toHaveTextContent(CLI_FEATURES.claudeOnlyReason.fastMode('Grok'));
    expect(row('style')).toHaveAttribute('data-dimmed');
    expect(row('effort')).not.toHaveAttribute('data-dimmed');
  });

  it('the model chip\'s hover also carries the CLI\'s words, never ours', async () => {
    renderWithIdx(<Composer />, { client: host('grok'), state: state('grok', 'started', 'grok-4.7-build-fast') });
    const chip = await screen.findByRole('button', { name: 'Model: Grok 4.7 Fast' });
    expect(chip).toHaveAttribute('title', 'Model: Grok 4.7 Fast. Fast variant. 2x the price.');
  });

  for (const id of ['cur', 'gem'] as const) {
    it(`${KIND[id]}: no row is missing; what the CLI lacks is dimmed with a reason`, async () => {
      const { user } = renderWithIdx(<Composer />, { client: host(id), state: state(id, 'started', MODELS.autoAlias) });
      await open(user);
      for (const r of ['cli', 'account', 'model', 'effort', 'mode', 'fast', 'style', 'context']) expect(row(r)).toBeInTheDocument();
      for (const r of ['fast', 'style']) { expect(row(r)).toHaveAttribute('data-dimmed'); expect(within(row(r)).getByText(/./, { selector: '[data-setting-note]' }).textContent).not.toBe(''); }
    });
  }

  it('shows the context fill once the CLI reported it', async () => {
    const messages = { s1: [makeMessage({ id: 'm1', role: 'assistant', parts: [{ type: 'context', usedTokens: 41_000, maxTokens: 100_000, percentage: 41 } as never] })] };
    const { user } = renderWithIdx(<Composer />, { client: host('personal'), state: state('personal', 'started', MODELS.defaultAlias, { messages }) });
    await open(user);
    expect(row('context')).not.toHaveAttribute('data-dimmed');
    expect(row('context')).toHaveTextContent('41% full');
  });

  it('icons and tones: every row has its glyph; Bypass is ink like the other modes (the bypass colour rule)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host('personal'), state: state('personal', 'started', MODELS.defaultAlias, { draft: { model: MODELS.defaultAlias, mode: 'bypass', profileId: 'personal' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, permissionMode: 'bypass', chatOptions: { fastMode: true } }) } }) });
    await open(user);
    for (const id of ['cli', 'account', 'model', 'effort', 'mode', 'fast', 'style', 'context']) expect(row(id).querySelector('svg')).not.toBeNull();
    expect(row('mode')).not.toHaveAttribute('data-tone');
    expect(row('fast')).not.toHaveAttribute('data-tone');
    expect(row('model')).not.toHaveAttribute('data-tone');
    expect(screen.getByTestId('chat-settings-chip').querySelector('svg')!.getAttribute('class') ?? '').not.toMatch(/danger/);
  });

  it('an Antigravity chat has no composer: the header carries the chip, and every CLI-owned setting says so', async () => {
    const agy = makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
    const { user } = renderWithIdx(<SessionHeader />, { client: host('gem'), state: { ...state('gem', 'started', MODELS.autoAlias), profiles: [agy], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'agy', providerSessionId: 'x' }) } } });
    await open(user);
    expect(row('cli')).toHaveTextContent('Antigravity');
    for (const r of ['model', 'effort', 'fast', 'style']) expect(row(r)).toHaveTextContent(CHAT_SETTINGS.ownTerminal('Antigravity'));
    // IDX-734: Mode is real for Antigravity (a launch flag); the row says a change waits for the next start or resume.
    expect(row('mode')).toHaveTextContent(AGY_MODES.appliesNext);
    expect(row('mode')).not.toHaveTextContent(CHAT_SETTINGS.ownTerminal('Antigravity'));
  });

  it('an Antigravity account with the chat view switched on has a real composer: no terminal-only line, no hard-coded model note', async () => {
    const agy = makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-google', env: { [AGY_CHAT.personalChatEnv]: AGY_CHAT.personalChatValue } });
    const { user } = renderWithIdx(<Composer />, { client: host('gem'), state: { ...state('gem', 'started', MODELS.autoAlias), profiles: [agy], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'agy', providerSessionId: 'agy:x' }) } } });
    await open(user);
    expect(row('cli')).toHaveTextContent('Antigravity');
    for (const r of ['model', 'effort', 'mode', 'fast', 'style']) expect(row(r)).not.toHaveTextContent(CHAT_SETTINGS.ownTerminal('Antigravity'));
    expect(row('mode')).not.toHaveTextContent(AGY_MODES.appliesNext);
    expect(row('model')).not.toHaveTextContent(/lists its models/);
  });
});
