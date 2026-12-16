import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTING_HOMES, SMART_TITLES, settingsOf, type SettingsEntryId } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { openFolds, openLists } from '../test/openFolds';
import type { SettingsSection } from '../store/store';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useToasts } from '../ui';
import { SettingsView } from './SettingsView';

/**
 * IDX-1165 (wave 4, L1): General, Notifications, Keyboard (and Appearance, the reference page). Every home of those entries is on its page once, General at rest
 * fits in 15 rows (14 with no saved site), a changed row shows its dot and its reset, a reset offers Undo and Undo puts the value back, and no help line runs over 80.
 */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const host = () => {
  let settings: Record<string, unknown> = {};
  return createFakeHost({
    'settings.get': () => settings as never,
    'settings.set': ((p: Record<string, unknown>) => { settings = { ...settings, ...p }; return settings; }) as never,
    'settings.reset': ((p: { keys: string[] }) => { settings = { ...settings }; for (const k of p.keys) delete settings[k]; return settings; }) as never,
    'phone.status': () => ({ enabled: true, lan: false, tailscale: { installed: true, running: true, serving: true, dnsName: 'a.ts.net', serveCommand: '' }, devices: [] }) as never,
  });
};
const page = async (section: SettingsSection, open = true) => {
  const client = host();
  const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: section } });
  await settle();
  if (open) { await openFolds(); await openLists(); }
  await settle();
  return { ...r, client };
};
const row = (key: string) => document.querySelector(`[data-setting-key="${key}"]`) as HTMLElement;

afterEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); useToasts.setState({ items: [] }); });

describe('IDX-1165 L1: General, Notifications, Keyboard, Appearance', () => {
  for (const [entry, section] of [['general', 'general'], ['notifications', 'notifications'], ['shortcuts', 'shortcuts'], ['appearance', 'appearance']] as const satisfies readonly (readonly [SettingsEntryId, SettingsSection])[]) {
    it(`${entry}: every home of the entry that has a control is on the page exactly once, with a help line of at most 80 characters`, async () => {
      if (entry === 'general') usePrefs.getState().update({ linkSites: { 'example.com': 'browser' } });
      await page(section);
      for (const { key, home } of settingsOf(entry)) {
        if (key === 'displaySizeByWindow') continue; // only while this window has its own size
        if (key === 'smartTitlesModel') continue; // only while the chat-title engine is the local model (IDX-1553 below)
        const hits = document.querySelectorAll(`[data-setting-key="${key}"]`);
        expect(hits.length, `${entry}: ${key}`).toBe(1);
        const help = hits[0]!.querySelector('[data-setting-help] > span:first-child')?.textContent ?? '';
        expect(help.length, `${key}: ${help}`).toBeLessThanOrEqual(80);
        expect(home.help.length, `${key} home`).toBeLessThanOrEqual(80);
      }
    });
  }

  it('the page title and a section heading share one edge, and a two-line row keeps padding', async () => {
    await page('general');
    const title = screen.getByRole('heading', { level: 1 });
    expect(title.className).not.toContain('ps-[');
    const help = row('chatSurface');
    expect(help.className).toContain('min-h-13');
    expect(help.className).toContain('py-2');
    expect(help.className).not.toMatch(/\bpy-0\b/);
    const section = document.querySelector('[data-settings-section="After a restart"]') as HTMLElement;
    expect(section.className).toContain('gap-2');
    expect(section.firstElementChild?.className).toContain('h-7');
    expect(section.parentElement?.className).toMatch(/\bgap-[78]\b/); // the Advanced fold stacks its sections at gap-8
  });

  it('General at rest shows at most 15 rows (14 with no saved site) and the Advanced fold says how many it holds', async () => {
    await page('general', false);
    const rows = document.querySelectorAll('[data-settings-row]');
    expect(rows.length).toBeLessThanOrEqual(14);
    expect(screen.getByRole('button', { name: /Advanced · \d+ settings/ })).toBeInTheDocument();
    usePrefs.getState().update({ linkSites: { 'example.com': 'browser' } });
    await settle();
    expect(document.querySelectorAll('[data-settings-row]').length).toBeLessThanOrEqual(15);
  });

  it('a changed prefs row shows a dot and its reset; reset offers Undo and Undo puts the value back (newChatCli)', async () => {
    usePrefs.getState().update({ newChatCli: 'gemini' });
    const { user } = await page('profiles', false);
    expect(row('newChatCli').querySelector('[data-changed-dot]')).not.toBeNull();
    await user.click(within(row('newChatCli')).getByRole('button', { name: /Reset to default: New chats open in/ }));
    expect(usePrefs.getState().newChatCli).toBe('last');
    const toast = useToasts.getState().items.at(-1)!;
    expect(toast.title).toMatch(/Reset .*New chats open in/);
    act(() => { toast.action!.onClick(); });
    expect(usePrefs.getState().newChatCli).toBe('gemini');
  });

  it('a changed host row shows a dot and resets through settings.reset (keepAwake)', async () => {
    const { user, client } = await page('general', false);
    expect(row('keepAwake').querySelector('[data-changed-dot]')).toBeNull();
    await user.click(within(row('keepAwake')).getByRole('button', { name: /Keep the Mac awake/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Never' }));
    await waitFor(() => expect(row('keepAwake').querySelector('[data-changed-dot]')).not.toBeNull());
    await user.click(within(row('keepAwake')).getByRole('button', { name: /Reset to default/ }));
    expect(client.calls).toContainEqual({ method: 'settings.reset', params: { keys: ['keepAwake'] } });
    await waitFor(() => expect(row('keepAwake').querySelector('[data-changed-dot]')).toBeNull());
  });

  it('Notifications: Finished and Sound wait for the needs-me switch; Spend alerts and Email are there (Phone alerts live on the Phone page); Trust holds no email row', async () => {
    const { user } = await page('notifications');
    await waitFor(() => expect(within(row('notifyAttention')).getByRole('switch')).toBeEnabled());
    expect(within(row('notifyFinished')).getByRole('switch')).toBeEnabled();
    await user.click(within(row('notifyAttention')).getByRole('switch'));
    await waitFor(() => expect(within(row('notifyFinished')).getByRole('switch')).toBeDisabled());
    for (const name of ['On this Mac', 'Watch alerts', 'Spend alerts', 'Email']) expect(document.querySelector(`[data-settings-section="${name}"]`), name).not.toBeNull();
    expect(row('spendAlerts.dayUsd')).not.toBeNull();
    expect(SETTING_HOMES.bypassNoticeEmail).toMatchObject({ kind: 'setting', entry: 'notifications' });
  });

  it('Keyboard: the shortcut list has a filter', async () => {
    const { user } = await page('shortcuts');
    await user.click(screen.getByTestId('shortcut-list-toggle')); // ticket 1327: the list is closed at rest
    const all = document.querySelectorAll('[role="group"][aria-label]').length;
    await user.type(screen.getByRole('searchbox', { name: 'Filter shortcuts' }), 'palette');
    const some = document.querySelectorAll('[role="group"][aria-label]').length;
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(all);
  });
});

describe('IDX-1553: Smart titles model row', () => {
  const withOllama = (result: { reachable: boolean; models: Array<{ name: string; size?: number }> }, initial: Record<string, unknown> = {}) => {
    let settings: Record<string, unknown> = { ...initial };
    const client = createFakeHost({
      'settings.get': () => settings as never,
      'settings.set': ((p: Record<string, unknown>) => { settings = { ...settings, ...p }; return settings; }) as never,
      'settings.reset': ((p: { keys: string[] }) => { settings = { ...settings }; for (const k of p.keys) delete settings[k]; return settings; }) as never,
      'session.smartModels': () => result as never,
    });
    return { client, saved: () => settings };
  };
  const mount = async (h: ReturnType<typeof withOllama>) => {
    renderWithIdx(<SettingsView />, { client: h.client, state: { view: 'settings', settingsSection: 'general' } });
    await settle();
    for (const t of document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
    await settle();
  };
  const help = (key: string) => row(key).querySelector('[data-setting-help] > span:first-child')?.textContent;

  it('shows Automatic plus the installed models, saves a choice, and Reset puts Automatic back', async () => {
    const h = withOllama({ reachable: true, models: [{ name: 'a:1b', size: 1 }, { name: 'b:9b', size: 9 }] }, { smartTitles: 'local' });
    await mount(h);
    const trigger = within(row('smartTitlesModel')).getByRole('button', { name: /^Model: Automatic/ });
    await act(async () => { trigger.click(); });
    const items = screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent);
    expect(items).toEqual(['Automatic', 'a:1b', 'b:9b']);
    await act(async () => { screen.getByRole('menuitemcheckbox', { name: 'b:9b' }).click(); });
    await settle();
    expect(h.saved().smartTitlesModel).toBe('b:9b');
    await act(async () => { within(row('smartTitlesModel')).getByRole('button', { name: /reset/i }).click(); });
    await settle();
    expect(h.saved().smartTitlesModel).toBeUndefined();
  });

  it('says in one line when the engine is Local and no chat model is installed, or Ollama is not running', async () => {
    await mount(withOllama({ reachable: true, models: [] }, { smartTitles: 'local' }));
    expect(help('smartTitlesModel')).toBe(SMART_TITLES.copy.noLocalModel);
    expect(help('smartTitles')).toBe(SMART_TITLES.copy.noLocalModel);
    cleanup();
    await mount(withOllama({ reachable: false, models: [] }, { smartTitles: 'local' }));
    expect(help('smartTitlesModel')).toBe(SMART_TITLES.copy.noOllama);
  });

  it('IDX-1763: a stored Off gets one offer line; Turn on picks Claude, and the line does not come back', async () => {
    const h = withOllama({ reachable: true, models: [] }, { smartTitles: 'off' });
    await mount(h);
    expect(screen.getByTestId('smart-titles-offer').textContent).toContain(SMART_TITLES.copy.offerLine);
    await act(async () => { screen.getByTestId('smart-titles-offer-yes').click(); });
    await settle();
    expect(h.saved()).toMatchObject({ smartTitles: 'claude', smartTitlesOffer: 'yes' });
    expect(screen.queryByTestId('smart-titles-offer')).toBeNull();
  });

  it('IDX-1763: Keep off answers the offer once and leaves the engine Off; an unset engine shows no offer', async () => {
    const h = withOllama({ reachable: true, models: [] }, { smartTitles: 'off' });
    await mount(h);
    await act(async () => { screen.getByTestId('smart-titles-offer-no').click(); });
    await settle();
    expect(h.saved()).toMatchObject({ smartTitles: 'off', smartTitlesOffer: 'no' });
    expect(screen.queryByTestId('smart-titles-offer')).toBeNull();
    cleanup();
    await mount(withOllama({ reachable: true, models: [] }));
    expect(screen.queryByTestId('smart-titles-offer')).toBeNull();
  });

  it('is not on the page when the engine is not Local', async () => {
    await mount(withOllama({ reachable: true, models: [{ name: 'a:1b' }] }, { smartTitles: 'gemini' }));
    expect(row('smartTitlesModel')).toBeNull();
  });
});
