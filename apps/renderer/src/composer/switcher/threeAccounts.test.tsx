import { MODEL_SWITCHER } from '#config';
import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AccountUsage, ModelInfo } from '../../host/rpc';
import { useAccountMeta } from '../../accounts/meta';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';

/*
 * ticket 1402 (owner, 25 Nov): "in the model picker it's very hard to pick accounts; duplicate models are shown when we have multiple
 * accounts … after picking, the details we show are mostly trimmed." His three Claude accounts: each model once, the account a clear
 * one-click choice with its own limit, and the chip naming the account by its short name.
 */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName: string): ModelInfo => ({ value, displayName, description: `${displayName} line` } as ModelInfo);
const CLAUDE = [m('opus', 'Opus 5.5'), m('sonnet', 'Sonnet 5.5'), m('haiku', 'Haiku 5.5')];
const main = makeProfile({ id: 'main', label: 'Main Claude Sub', kind: 'claude-subscription' });
const second = makeProfile({ id: 'second', label: 'Second Claude Sub', kind: 'claude-keychain' });
const dub = makeProfile({ id: 'dub', label: 'Claude Dubmate', kind: 'claude-keychain' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const profiles = [main, second, dub, gem];
const week = (id: string, percent: number): AccountUsage => ({ accountId: id, windows: [{ id: 'seven_day', percent, resetsAt: Date.now() + 86_400_000 }], updatedAt: Date.now() } as AccountUsage);
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: p.id === 'gem' ? [m('gemini-3-pro', 'Gemini 3 Pro')] : CLAUDE, source: 'cli' }),
  'session.models': () => CLAUDE,
  'session.setAccount': ((p: { sessionId: string; profileId: string }) => makeSession({ id: p.sessionId, projectId: 'p1', profileId: p.profileId, model: 'opus' })) as never,
} as never);
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles };
const draft = () => ({ ...base, activeSessionByProject: { p1: null }, draft: { model: 'opus', mode: 'ask' as const, profileId: 'dub' } }) as never;
const started = () => ({ ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'dub' }) } }) as never;

beforeEach(() => {
  act(() => {
    useAccountMeta.setState({ usage: { main: week('main', 100), second: week('second', 11), dub: week('dub', 8) }, details: {}, loaded: true });
    useSwitcher.getState().close();
  });
});

describe('ticket 1402 three accounts of one agent', () => {
  it('the chip names the model and the account by its short name: "Opus 5.5 · Dubmate"', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    const chip = await screen.findByRole('button', { name: 'Model: Opus 5.5 · Dubmate' });
    expect(chip.querySelector('[data-picker-account]')?.textContent).toBe(C.chipAccount('Dubmate'));
    expect(chip.className).not.toContain('max-w-56');
  });

  it('the Claude mark shows each model ONCE, under an account row naming Main, Second and Dubmate with their own limits', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    await user.click(within(tray).getByRole('button', { name: 'Claude' }));
    const names = within(tray).getAllByRole('option').map((o) => (o.textContent ?? '').trim());
    for (const model of ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']) expect(names.filter((n) => n.startsWith(model))).toHaveLength(1);
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((b) => b.querySelector('.font-medium')?.textContent)).toEqual(['Main', 'Second', 'Dubmate']);
    expect(buttons.map((b) => b.querySelector('[data-account-limit]')?.textContent ?? '')).toEqual([C.short.left(0), C.short.left(89), C.short.left(92)]);
    const inUse = buttons.find((b) => b.hasAttribute('data-in-use'))!;
    expect(inUse.textContent).toContain('Dubmate');
    expect(inUse).toHaveAttribute('aria-pressed', 'true');
  });

  it('search finds each model once (the account in view stands for it), never three look-alike rows', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await openModelTray(user);
    await user.keyboard('opus');
    const tray = screen.getByRole('dialog', { name: C.label });
    const rows = within(tray).getAllByRole('option');
    expect(rows.filter((o) => (o.textContent ?? '').startsWith('Opus 5.5'))).toHaveLength(1);
    expect(rows[0]!.id).toContain('-opt-dub:opus');
  });

  it('a new chat takes another account in one click, with no question', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    await user.click(within(row).getByRole('button', { name: /^Second/ }));
    expect(store.getState().draft.profileId).toBe('second');
    expect(screen.queryByTestId('switch-warning')).toBeNull();
    expect(within(row).getByRole('button', { name: /^Second/ })).toHaveAttribute('data-in-use');
  });

  it('a started chat moves to another account from the same row, after the usual warning', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    await user.click(within(row).getByRole('button', { name: /^Main/ }));
    expect(await screen.findByTestId('switch-warning')).toBeInTheDocument();
  });

  it('review: "Has quota left" on while the chat is on a full account still finds the model, once', async () => {
    const st = { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'main' }) } } as never;
    const { usePrefs } = await import('../../theme/prefs');
    act(() => { usePrefs.getState().update({ pickerInclude: ['quota'] as never }); });
    try {
      const { user } = renderWithIdx(<Composer />, { client: host(), state: st });
      await openModelTray(user);
      await user.keyboard('opus');
      const tray = screen.getByRole('dialog', { name: C.label });
      const opus = within(tray).getAllByRole('option').filter((o) => (o.textContent ?? '').startsWith('Opus 5.5'));
      expect(opus).toHaveLength(1);
    } finally {
      act(() => { usePrefs.getState().update({ pickerInclude: [] }); });
    }
  });

  it('review: Switch agent at a limit opens on the suggested account; choosing the chat\'s own account in the row shows its list', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await screen.findByRole('button', { name: /^Model: / });
    act(() => { useSwitcher.getState().open('s1', 'search', 'second'); });
    const tray = await screen.findByRole('dialog', { name: C.label });
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    expect(within(row).getByRole('button', { name: /^Second/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(tray).getAllByRole('option')[0]!.id).toContain('-opt-second:');
    await user.click(within(row).getByRole('button', { name: /^Dubmate/ }));
    expect(within(row).getByRole('button', { name: /^Dubmate/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(tray).getAllByRole('option').every((o) => o.id.includes('-opt-dub:'))).toBe(true);
  });

  it('keys: ⌥← / ⌥→ step through the accounts (view only, no question); Enter on a model then asks to move a started chat', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(within(row).getByRole('button', { name: /^Second/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(tray).getAllByRole('option').every((o) => o.id.includes('-opt-second:'))).toBe(true);
    expect(screen.queryByTestId('switch-warning')).toBeNull();
    await user.keyboard('{Alt>}{ArrowRight}{ArrowRight}{/Alt}');
    expect(within(row).getByRole('button', { name: /^Dubmate/ })).toHaveAttribute('aria-pressed', 'true'); // stops at the end
    await user.keyboard('{Alt>}{ArrowLeft}{ArrowLeft}{/Alt}{Enter}');
    expect(await screen.findByTestId('switch-warning')).toBeInTheDocument();
  });

  it('keys: while a search is typed the account row is gone and ⌥← is left to the text field (word jump)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    await user.keyboard('opus');
    expect(tray.querySelector('[data-account-row]')).toBeNull();
    const field = within(tray).getByRole('combobox');
    const ev = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
    field.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('keys: in a new chat, ⌥→ then Enter takes that account with the highlighted model', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    await openModelTray(user);
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}{Enter}');
    expect(store.getState().draft.profileId).toBe('second');
  });

  it('an agent with one account shows no account row and no account on the chip', async () => {
    const one = { ...base, profiles: [dub, gem], activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'dub' }) } } as never;
    const { user } = renderWithIdx(<Composer />, { client: host(), state: one });
    await screen.findByRole('button', { name: 'Model: Opus 5.5' });
    const tray = await openModelTray(user);
    expect(tray.querySelector('[data-account-row]')).toBeNull();
  });
});
