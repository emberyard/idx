import { MODE_MENU, MODELS, PERMISSION_MODES, type PermissionModeId } from '#config';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ModeGlyph } from '../ui/ModeGlyph';
import { BypassConfirm } from './BypassConfirm';
import { ChatSettingsChip } from './ChatSettings';
import { Composer } from './Composer';
import { ChatScopeProvider } from '../store/chatScope';
import { ModePicker } from './Pickers';
import { openChatOptions } from '../test/composerMenus';
const MODES = PERMISSION_MODES.map((m) => m.id) as PermissionModeId[];
const info = (id: PermissionModeId) => PERMISSION_MODES.find((m) => m.id === id)!;
/** Every class painted by an element and everything inside it. */
const painted = (el: Element): string => [el, ...el.querySelectorAll('*')].map((e) => e.getAttribute('class') ?? '').join(' ');
const NOT_A_MODE_COLOUR = /(?:^|\s|:)(?:text|bg|border|ring|fill|stroke|outline)-(?:attn|warning|error|info|status-(?:approval|error|working|input|plan)|success|ok)(?:-[a-z]+)?(?![\w-])/;

/** The rule, per place: ink for every mode, including Bypass, and nothing amber, in the element and all its children. */
function expectTone(el: Element, id: PermissionModeId, where: string): void {
  const css = painted(el);
  expect(css, `${where} / ${id}: a mode is never amber, warning, error, info or a status colour`).not.toMatch(NOT_A_MODE_COLOUR);
  expect(css, `${where} / ${id}: a mode is never red`).not.toMatch(/danger/);
}
/** The mode's own icon, drawn (so the shape says it, not only the colour). */
function expectIcon(el: Element, id: PermissionModeId, where: string): void {
  expect(el.querySelector(`svg[class*="lucide-${info(id).icon}"]`), `${where} / ${id}: draws the ${info(id).icon} icon`).not.toBeNull();
}
/** The bars: a mode fills `step` of the 4 bars. */
function expectBars(el: Element, id: PermissionModeId, where: string): void {
  const bars = el.querySelector('[data-mode-bars]');
  expect(bars, `${where} / ${id}: draws the bars`).not.toBeNull();
  expect(bars!.getAttribute('data-mode-bars')).toBe(String(info(id).step));
  expect(bars!.querySelectorAll('[data-on]')).toHaveLength(info(id).step);
}

const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
const host = () => createFakeHost({
  'account.models': () => ({ models: [{ value: MODELS.defaultAlias, displayName: 'Default', isDefault: true }], source: 'cli' }),
  'session.models': () => [{ value: MODELS.defaultAlias, displayName: 'Default', isDefault: true }],
  'session.chatOptionsInfo': () => ({ outputStyle: 'default', availableOutputStyles: ['default'], fastModeState: 'off' }),
} as never);
const chat = (mode: PermissionModeId, extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles,
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, permissionMode: mode }) },
  messages: { s1: [makeMessage({ id: 'm1', role: 'assistant', parts: [{ type: 'context', usedTokens: 10_000, maxTokens: 100_000, percentage: 10 } as never] })] },
  live: { s1: true as const }, draft: { model: MODELS.defaultAlias, mode, profileId: 'personal' }, ...extra,
});
afterEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); try { localStorage.clear(); } catch { /* none */ } });

describe('every mode in every place (ticket 1171)', () => {
  it('the mode table: steps 0-4, Bypass is the only step 4, and no mode is red', () => {
    expect(MODES.map((m) => info(m).step).sort()).toEqual([0, 1, 1, 2, 3, 4]);
    expect(PERMISSION_MODES.filter((m) => m.step === 4).map((m) => m.id)).toEqual(['bypass']);
  });

  for (const id of MODES) {
    it(`${id}: composer chip, chat settings row and options, and the line above the box`, async () => {
      usePrefs.getState().update({ defaultMode: id === 'ask' ? 'plan' : 'ask' }); // ticket 1877: the chip shows when the mode is not the usual one
      const { user } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: chat(id) });
      // The chip.
      const chip = await screen.findByRole('button', { name: `Mode: ${info(id).label}` });
      expectTone(chip, id, 'composer chip');
      // v5: a shield and the word, no chevron. Run without asking wears the alert shield (ink, the colour rule), every other mode the plain shield.
      expect(chip.querySelector('svg.lucide-chevron-down'), 'composer chip / no chevron').toBeNull();
      expect(chip.querySelector(id === 'bypass' ? 'svg.lucide-shield-alert' : 'svg.lucide-shield'), 'composer chip / the shield').not.toBeNull();
      expect(chip).toHaveTextContent(info(id).label);
      expect(chip.className).not.toMatch(/danger/);
      expect(chip).not.toHaveClass('bg-danger-surface');
      expect(chip.querySelector('[data-mode-bars]'), 'composer chip does not repeat the bars beside the word').toBeNull();
      expect(document.querySelector('[data-bypass-notice]')).toBeNull();
      if (id === 'bypass') expect(chip.querySelector('[data-mode-caution-glyph]')).not.toBeNull();
      else expect(chip.querySelector('[data-mode-caution-glyph]')).toBeNull();
      // Chat settings: the row, then its options.
      await openChatOptions(user);
      const popover = screen.getByTestId('chat-settings-popover');
      const row = within(popover).getByTestId('chat-setting-mode');
      expectTone(row.querySelector('button, [role="group"]')!, id, 'chat settings row');
      expectIcon(row, id, 'chat settings row');
      expectBars(row, id, 'chat settings row');
      expect(row).not.toHaveAttribute('data-tone');
      await user.click(row.querySelector('button')!);
      for (const opt of within(row).getAllByRole('radio')) {
        const oid = MODES.find((m) => opt.textContent?.startsWith(info(m).label))!;
        expectTone(opt, oid, 'chat settings option');
        expectBars(opt, oid, 'chat settings option');
      }
    });

    it(`${id}: its row in the mode menu`, async () => {
      const { user } = renderWithIdx(<ModePicker />, { state: chat(id) });
      await user.click(await screen.findByRole('button', { name: `Mode: ${info(id).label}` }));
      // ticket 1406, 1953: a chat on a mode under More shows its row in the main list too (checked).
      const item = screen.getAllByRole('menuitemcheckbox').find((i) => i.textContent?.startsWith(info(id).label))!;
      expect(item).toBeDefined();
      // IDX-1183 R3-34: the mode menu is one line. Bars and the red Bypass label left this menu; the icon and the word stay.
      expect(item.querySelector('[data-mode-bars]')).toBeNull();
      expect(painted(item)).not.toMatch(/danger/);
      expectIcon(item, id, 'mode menu row');
      expect(item).toHaveAttribute('aria-checked', 'true');
    });

  }

  it('a chat in Run without asking shows the caution on the chip and no notice above the box', async () => {
    usePrefs.setState({ ...DEFAULT_PREFS, runWithoutAskingSeen: true });
    renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: chat('bypass') });
    expect(await screen.findByRole('form', { name: 'Composer' })).not.toHaveAttribute('data-mode', 'bypass');
    expect(document.querySelector('[data-bypass-notice]')).toBeNull();
    expect(document.querySelector('[data-picker="mode"] [data-mode-caution-glyph]')).not.toBeNull();
  });
  it('with two chat columns, + and Permission mode opens the menu of its own chat (ticket 1953)', async () => {
    const base = chat(DEFAULT_PREFS.defaultMode as PermissionModeId);
    const state = { ...base, sessions: { ...base.sessions, s2: { ...base.sessions.s1, id: 's2' } }, live: { s1: true as const, s2: true as const } };
    const column = (sessionId: string, at: number) => (
      <ChatScopeProvider value={{ sessionId, focused: at === 0, column: at, columns: 2, rail: false }}><div data-col={sessionId}><Composer /></div></ChatScopeProvider>
    );
    const { user } = renderWithIdx(<>{column('s1', 0)}{column('s2', 1)}</>, { client: host(), state });
    const [first, second] = [...document.querySelectorAll<HTMLElement>('[data-col]')] as [HTMLElement, HTMLElement];
    await user.click(second.querySelector<HTMLElement>('[data-plus]')!);
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.entry }));
    await vi.waitFor(() => expect(second.querySelector('[data-picker="mode"]')).toHaveAttribute('aria-expanded', 'true'));
    expect(first.querySelector('[data-picker="mode"]')).toBeNull();
  });
  it('Bypass confirmation names the mode with its icon and word, not the bars', () => {
    renderWithIdx(<BypassConfirm open scope="thisProject" onCancel={() => {}} onConfirm={() => {}} />);
    const mark = document.querySelector('[data-bypass-mark]')!;
    expectTone(mark, 'bypass', 'bypass confirm');
    expectIcon(mark, 'bypass', 'bypass confirm');
    expect(mark.querySelector('[data-mode-bars]')).toBeNull();
  });

  it('the bars fill exactly `step` of 4 and are decoration (hidden from the accessibility tree)', () => {
    for (const id of MODES) {
      const { container, unmount } = renderWithIdx(<ModeGlyph mode={id} />);
      const bars = container.querySelector('[data-mode-bars]')!;
      expect(bars).toHaveAttribute('aria-hidden', 'true');
      expect(bars.children).toHaveLength(4);
      expect(bars.querySelectorAll('[data-on]')).toHaveLength(info(id).step);
      unmount();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Drift guard: a NEW place that shows a mode must be added here (and rendered above), or this fails.
// ---------------------------------------------------------------------------------------------------------------------------------
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? sourceFiles(p) : /\.tsx?$/.test(n) && !/\.test\.|\.d\.ts$/.test(n) ? [p] : [];
});
/** Source files that DRAW a mode's name, icon or colour, and where each is tested. Files that only read the mode (to send it, remember it, cycle it) are not places. */
const MODE_PLACES: Record<string, string> = {
  'composer/Pickers.tsx': 'composer chip + mode menu rows (this file)',
  'composer/switcher/ModelSwitcher.tsx': 'model tray footer names the mode; the carry confirm names the mode the new chat starts in (plain words, no colour)',
  'composer/switcher/switcherModel.ts': 'the modes an agent offers and the safe start mode of a carried chat (no drawing)',
  'composer/ChatSettings.tsx': 'chat settings row + options (this file)',
  'composer/BypassConfirm.tsx': 'confirmation dialog for Settings and project Trust (this file)',
  'sidebar/marks.tsx': 'sidebar chat + project badge (this file)',
  'sidebar/rowDetail.ts': 'badge rule (this file, sidebar/previewLine.test.ts)',
  'ui/ModeGlyph.tsx': 'the shared colour classes and bars (this file)',
  'settings/TrustSettings.tsx': 'Settings Trust tabs (settings/TrustSettings.test.tsx)',
  'ui/Tabs.tsx': 'the red Bypass tab (settings/TrustSettings.test.tsx)',
  'ui/DropdownMenu.tsx': 'caution row = danger (this file)',
  'composer/modeIcons.ts': 'mode icon table (this file)',
  // These read a mode to do something else; they paint no mode colour of their own.
  'composer/Composer.tsx': 'Shift+Tab note is text; the box draws no notice',
  'store/cliSwitch.ts': 'a text note about a mode change',
  'store/modes.ts': 'mode memory (no drawing)',
  'sidebar/ProjectRow.tsx': 'mounts ModeBadge',
  'shell/placeMenu.ts': 'a text label of the trust level',
  'schedules/ScheduledPage.tsx': 'the schedule form picks a mode by name (schedules/ScheduledPage.test.tsx)',
};
describe('drift guard: every source that draws a mode is a known place', () => {
  const needle = /\bpermissionModeInfo\(|\bPERMISSION_MODES\b|\bModeGlyph\b|\bModeBadge\b|\bTRUST_LEVELS\[/;
  it('lists the places', () => {
    const found = sourceFiles(SRC).map((p) => relative(SRC, p)).filter((rel) => rel !== 'config.ts' && needle.test(readFileSync(join(SRC, rel), 'utf8')));
    const unknown = found.filter((f) => !(f in MODE_PLACES));
    expect(unknown, `these files draw or branch on a mode but are not in MODE_PLACES (render them in the matrix above, then add them): ${unknown.join(', ')}`).toEqual([]);
    for (const f of Object.keys(MODE_PLACES)) expect(statSync(join(SRC, f)).isFile(), f).toBe(true);
  });
  it('no mode place paints a mode amber, warning or info (files may still carry other amber for a meter)', () => {
    for (const f of ['composer/Pickers.tsx', 'ui/ModeGlyph.tsx', 'composer/BypassConfirm.tsx', 'settings/TrustSettings.tsx']) {
      const src = readFileSync(join(SRC, f), 'utf8');
      const hits = [...src.matchAll(/(?:text|bg|border)-(?:attn(?:-[a-z]+)?|warning(?:-[a-z]+)?|info(?:-[a-z]+)?|status-approval)\b/g)].map((m) => m[0]);
      // Pickers.tsx keeps one `warning-foreground`: the metered-account chip (lane S moves it), which is not a mode.
      expect(hits.filter((h) => !(f === 'composer/Pickers.tsx' && h === 'text-warning-foreground')), f).toEqual([]);
    }
  });
});

describe('Run without asking lives on the chip', () => {
  it('a chat opened in that mode shows the chip and no notice', async () => {
    usePrefs.setState({ ...DEFAULT_PREFS, runWithoutAskingSeen: true });
    renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: chat('bypass') });
    await screen.findByRole('form', { name: 'Composer' });
    expect(document.querySelector('[data-bypass-notice]')).toBeNull();
    expect(document.querySelector('[data-picker="mode"] [data-mode-caution-glyph]')).not.toBeNull();
  });
});
