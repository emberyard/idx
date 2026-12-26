import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { COMPOSER, NEW_CHAT_CLI } from '#config';
import { AntigravityStart } from '../antigravity/AntigravityChat';
import { SwitchNote } from '../composer/SwitchNote';
import { placeMenu } from '../shell/placeMenu';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { draftMemory, resetRestoreMemoryForTests } from './restoreMemory';
import { createIdxStore } from './store';

const agy = makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-default' });
beforeEach(() => { localStorage.clear(); resetRestoreMemoryForTests(); usePrefs.setState(sanitizePrefs({})); });

describe('IDX-471: the switch note and the Antigravity draft', () => {
  it('the note shows under the pickers when a switch changed something, and nothing otherwise', () => {
    const { unmount } = renderWithIdx(<SwitchNote />, { state: { draft: { model: null, mode: 'ask', profileId: 'agy', switchNote: "Plan only isn't available in Cursor: using Ask first." } } });
    expect(screen.getByTestId('switch-note')).toHaveTextContent("Plan only isn't available in Cursor: using Ask first.");
    unmount();
    renderWithIdx(<SwitchNote />, { state: { draft: { model: null, mode: 'ask', profileId: 'agy' } } });
    expect(screen.queryByTestId('switch-note')).toBeNull();
  });
  it('Antigravity shows the text and attachments typed before the switch, clearly kept and not sent', () => {
    draftMemory.set('p1', { text: 'fix the login redirect', attachments: [{ path: '/a.png', name: 'a.png' } as never, { path: '/b.png', name: 'b.png' } as never] }, true);
    renderWithIdx(<AntigravityStart />, { state: { activeProjectId: 'p1', profiles: [agy], draft: { model: null, mode: 'ask', profileId: 'agy' } } });
    const kept = screen.getByTestId('antigravity-kept-draft');
    expect(kept).toHaveTextContent('fix the login redirect');
  });
  it('nothing typed: the box shows the placeholder, not a draft', () => {
    renderWithIdx(<AntigravityStart />, { state: { activeProjectId: 'p1', profiles: [agy], draft: { model: null, mode: 'ask', profileId: 'agy' } } });
    expect(screen.getByTestId('antigravity-kept-draft')).toHaveTextContent(COMPOSER.placeholderNew);
  });
});

describe('IDX-471: "New chats start with" in Settings and in the project menu', () => {
  it('Settings: defaults to Last used; picking a CLI is stored', async () => {
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    const more = document.querySelector('[data-advanced-toggle][aria-expanded=false]'); // ticket 1928: it may sit behind More settings
    if (more && !screen.queryByRole('button', { name: `${NEW_CHAT_CLI.rowCopy.agent}: ${NEW_CHAT_CLI.lastLabel}` })) await user.click(more as HTMLElement);
    const trigger = screen.getByRole('button', { name: `${NEW_CHAT_CLI.rowCopy.agent}: ${NEW_CHAT_CLI.lastLabel}` });
    await user.click(trigger);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Grok' }));
    expect(usePrefs.getState().newChatCli).toBe('grok');
    expect(screen.getByRole('button', { name: `${NEW_CHAT_CLI.rowCopy.agent}: Grok` })).toBeInTheDocument();
  });
  it('project menu: a submenu with Follow Settings and every tool; a pick pins the project', () => {
    const p = makeProject({ id: 'p1', kind: 'repo' });
    const store = createIdxStore('w1', { projects: { p1: p } });
    const entry = placeMenu(p, createActions(createFakeHost({}), store), { rename: () => undefined, openIn: () => [] })
      .flatMap((e) => (e.kind === 'item' && e.submenu ? e.submenu : [e])).find((e) => e.id === 'start-cli'); // ticket 639: under Project settings ▸
    expect(entry).toMatchObject({ label: NEW_CHAT_CLI.menuLabel, tooltip: `${NEW_CHAT_CLI.lastLabel} · ${NEW_CHAT_CLI.settingsWord}` });
    const sub = (entry as { submenu: Array<{ id: string; label?: string; checked?: boolean; onSelect?: () => void }> }).submenu;
    expect(sub.filter((e) => e.id.startsWith('start-cli-') && e.id !== 'start-cli-hint').map((e) => e.label)).toEqual(['Follow Settings', 'Claude', 'Codex', 'Gemini', 'Antigravity', 'Grok', 'Cursor', 'Kimi', 'OpenCode', 'DeepSeek Harness']);
    expect(sub.find((e) => e.id === 'start-cli-follow')?.checked).toBe(true);
    sub.find((e) => e.id === 'start-cli-cursor')?.onSelect?.();
    expect(usePrefs.getState().newChatCliByProject).toEqual({ p1: 'cursor' });
    sub.find((e) => e.id === 'start-cli-follow')?.onSelect?.();
    expect(usePrefs.getState().newChatCliByProject).toEqual({});
  });
});
