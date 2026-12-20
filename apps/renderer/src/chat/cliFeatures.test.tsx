import { CHAT_ACTIONS, CLI_FEATURES, MODELS } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EffortPicker } from '../composer/ChatOptionsPickers';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { chatCli, featureState } from './cliFeatures';
import { SessionHeader } from './SessionHeader';

/**
 * ticket 473 (decision D2), the audit test: for each of the five CLIs, every control in the standard set is present, either
 * enabled or dimmed with a reason (hover text and accessible description), and never absent.
 */
type Cli = (typeof CLI_FEATURES.clis)[number];
const SETUP: Record<Cli, { kind: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh'; profile: ReturnType<typeof makeProfile> }> = {
  claude: { kind: 'claude', profile: makeProfile({ id: 'pf', label: 'Personal', kind: 'claude-default' }) },
  codex: { kind: 'codex', profile: makeProfile({ id: 'pf', label: 'Codex', provider: 'codex', kind: 'codex-default' }) },
  gemini: { kind: 'gemini', profile: makeProfile({ id: 'pf', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }) },
  grok: { kind: 'grok', profile: makeProfile({ id: 'pf', label: 'Grok', provider: 'grok', kind: 'grok-default' }) },
  cursor: { kind: 'cursor', profile: makeProfile({ id: 'pf', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }) },
  kimi: { kind: 'kimi', profile: makeProfile({ id: 'pf', label: 'Kimi', provider: 'kimi', kind: 'kimi-default' }) },
  opencode: { kind: 'opencode', profile: makeProfile({ id: 'pf', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default' }) },
  dsh: { kind: 'dsh', profile: makeProfile({ id: 'pf', label: 'DeepSeek Harness', provider: 'dsh', kind: 'dsh-default' }) },
  antigravity: { kind: 'gemini', profile: makeProfile({ id: 'pf', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' }) },
};
// A model that supports effort and fast mode: Claude's controls are then fully enabled; other CLIs must still dim.
const LIST = [{ value: MODELS.defaultAlias, displayName: 'Default', description: '', isDefault: true, supportsEffort: true, effortLevels: ['low', 'high'], supportsFastMode: true }];
const MENU_ROWS: Array<[RegExp, (typeof CLI_FEATURES.controls)[number]]> = [
  [/^Fork/, 'fork'], [/^Fast mode/, 'fastMode'], [/^Output style/, 'outputStyle'], [/^Tool servers \(MCP\)/, 'mcp'],
  [/^Allow phone access/, 'phone'], [/^Continue on phone via terminal/, 'phoneTerminal'],
];

function render(cli: Cli) {
  const { kind, profile } = SETUP[cli];
  const client = createFakeHost({
    'context.pack': () => ({ text: 'PACK TEXT' }),
    'account.models': () => ({ models: LIST, source: 'cli' }), 'session.models': () => LIST,
    'session.chatOptionsInfo': () => ({ outputStyle: 'default', availableOutputStyles: ['default', 'Explanatory'], fastModeState: 'off' }),
  } as never);
  return renderWithIdx(<><SessionHeader /><EffortPicker /></>, { client, state: {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, activeSessionByProject: { p1: 's1' }, profiles: [profile], live: { s1: true as const },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, profileId: 'pf', model: MODELS.defaultAlias, providerSessionId: 'prov-1', title: 'T' }) },
    messages: { s1: [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello.')] })] },
  } });
}

describe('ticket 473: featureState (one table for the five CLIs)', () => {
  it('maps a session to its CLI, Antigravity being a Gemini chat on an Antigravity account', () => {
    expect([chatCli('claude', false), chatCli('gemini', false), chatCli('gemini', true), chatCli('grok', false), chatCli('cursor', false), chatCli('shell', false)]).toEqual(['claude', 'gemini', 'antigravity', 'grok', 'cursor', null]);
  });
  it('every control of every CLI is supported or has a non-empty one-line reason', () => {
    for (const cli of CLI_FEATURES.clis) for (const c of CLI_FEATURES.controls) {
      const s = featureState(cli, c);
      if (!s.supported) { expect(s.reason.length, `${cli} ${c}`).toBeGreaterThan(8); expect(s.reason).not.toContain('\n'); }
    }
    expect(featureState('claude', 'fork').supported).toBe(true);
    expect(CLI_FEATURES.contextNotReported('Cursor')).toBe('Not reported by Cursor');
  });
  it('the gaps closed for every agent: Kimi context, Codex effort and fork, OpenCode and DeepSeek Harness effort', () => {
    expect(featureState('kimi', 'context').supported).toBe(true);
    expect(featureState('codex', 'fork').supported).toBe(true);
    for (const cli of ['codex', 'opencode', 'dsh'] as const) expect(featureState(cli, 'effort').supported, cli).toBe(true);
    // Phone access is Remote Control, a Claude Code feature: Codex still says why.
    expect(featureState('codex', 'phone').supported).toBe(false);
    // Kimi's only switch (Thinking off) sent empty replies when tried: dimmed with that reason, never silently missing.
    const kimi = featureState('kimi', 'effort');
    expect(kimi.supported).toBe(false);
    expect('reason' in kimi ? kimi.reason : '').toMatch(/empty replies/);
  });
});

describe('ticket 473: every CLI shows the same controls in the same place (matrix)', () => {
  // Codex's chips (effort from its model list, fork, phone) are built in wave 6 lane C1, which removes this filter; its CLI-level table above is checked.
  for (const cli of CLI_FEATURES.clis.filter((c) => c !== 'codex')) {
    describe(cli, () => {
      it('Effort chip: present; enabled where the CLI has levels, else dimmed with its reason', async () => {
        render(cli);
        const want = featureState(cli, 'effort');
        if (want.supported) { expect(await screen.findByRole('button', { name: /^Thinking effort: Default/ })).not.toHaveAttribute('aria-disabled'); return; }
        const chip = await screen.findByRole('button', { name: `Thinking effort: ${CLI_FEATURES.unavailable}` });
        expect(chip).toHaveAttribute('aria-disabled', 'true');
        expect(chip).toHaveAttribute('data-picker', 'effort');
        expect(chip).toHaveAccessibleDescription(want.reason);
      });

      it('the dimmed chip shows its reason on hover and on keyboard focus, and pressing it does nothing', async () => {
        const { user } = render(cli);
        if (featureState(cli, 'effort').supported) return;
        const chip = await screen.findByRole('button', { name: `Thinking effort: ${CLI_FEATURES.unavailable}` });
        await user.hover(chip);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(CLI_FEATURES.effort[cli]!);
        await user.unhover(chip);
        await user.click(chip);
        expect(screen.queryByRole('menu')).toBeNull();
        await user.tab();
        chip.focus();
        expect(await screen.findByRole('tooltip')).toHaveTextContent(CLI_FEATURES.effort[cli]!);
      });

      // ticket 632 (H4 + menu rule): no context chip below the warn level, and no menu row while there is no figure (the reason is in Chat settings).
      it('Context window: no header chip and no menu row while the CLI reports no figure', async () => {
        const { user } = render(cli);
        expect(screen.queryByTestId('context-meter')).toBeNull();
        await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
        expect(within(screen.getByRole('menu', { name: 'Chat' })).queryByRole('menuitem', { name: new RegExp(`^${CLI_FEATURES.contextMenu}`) })).toBeNull();
      });

      // ticket 632 (replaces 473's dimmed rows): a row this CLI cannot do is left out; a supported one may still be absent while it cannot work now.
      it('chat menu: Fork, Fast mode, Output style, MCP and phone rows never show for a CLI that lacks them', async () => {
        const { user } = render(cli);
        await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
        const menu = screen.getByRole('menu', { name: 'Chat' });
        for (const [name, control] of MENU_ROWS) {
          const row = Array.from(menu.querySelectorAll('[role^="menuitem"]')).find((r) => name.test(r.textContent ?? ''));
          // an agent with no fork of its own still gets Fork: the app's fork from the hand-off summary, which says so.
          if (control === 'fork' && !featureState(cli, control).supported) { expect(row, `${cli} fork`).toBeDefined(); expect(row!.textContent).toContain(CHAT_ACTIONS.reasons.forkBySummary(CLI_FEATURES.names[cli])); continue; }
          if (!featureState(cli, control).supported) expect(row, `${cli} ${control}`).toBeUndefined();
          if (row) expect(row).not.toHaveAttribute('aria-disabled', 'true');
        }
      });
    });
  }
});

describe('Fork for an agent with no fork of its own', () => {
  it('opens a new chat on the same account with the hand-off summary in the box (nothing sent)', async () => {
    const { user, client, store } = render('grok');
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    await user.click(within(screen.getByRole('menu', { name: 'Chat' })).getByRole('menuitem', { name: /^Fork/ }));
    await waitFor(() => expect(store.getState().forkPending).toMatchObject({ parentId: 's1' }));
    expect(client.calls.some((c) => c.method === 'context.pack')).toBe(true);
    expect(client.calls.some((c) => c.method === 'session.fork')).toBe(false);
    expect(store.getState().draft.profileId).toBe('pf');
    expect(store.getState().composerPut?.text).toBe('');
    expect(store.getState().composerPut?.pasted).toEqual(['PACK TEXT']);
  });
});
