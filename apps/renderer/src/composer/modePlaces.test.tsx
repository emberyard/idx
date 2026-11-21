import { GLOSSARY, MENU_DANGER, MODE_MENU, MODELS, PERMISSION_MODES, type PermissionModeId } from '#config';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, afterEach } from 'vitest';
import { ModeChip } from '../chat/ModeChip';
import { modeForProject } from '../store/modes';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ModeGlyph } from '../ui/ModeGlyph';
import { ProjectName } from '../sidebar/ProjectRow';
import { SessionRow } from '../sidebar/SessionRow';
import { BypassConfirm, BypassNotice } from './BypassConfirm';
import { Composer } from './Composer';
import { ModePicker } from './Pickers';
import { openChatOptions } from '../test/composerMenus';

/**
 * Ticket 1171 (colour lane M): ONE mode scale, drawn the same in every place a mode is shown. This renders every mode in every place and
 * asserts the colour token it paints with, its icon and its word, so a new place cannot drift. Every mode is ink, including Bypass (the bypass colour rule); no mode is
 * ever `attn` (amber is Needs you), `warning`, `error`, `info` or `danger`; and a mode is never shown by colour alone (icon, word and bars are asserted too).
 *
 * The places (the second test lists the source files that show a mode and fails when one is not here):
 *  composer chip, mode menu row, chat settings row and its options, sidebar chat row, sidebar project row, header ModeChip,
 *  the line above the message box, the Bypass confirmation. (Settings tabs: settings/TrustSettings.test.tsx. Phone web: apps/phone/src/modeScale.test.tsx.
 *  Native: apps/mobile/test/modeScale.test.tsx.)
 */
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
      const { user } = renderWithIdx(<Composer />, { client: host(), state: chat(id) });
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
      const line = document.querySelector('[data-bypass-notice]');
      if (id === 'bypass') {
        expect(line).not.toBeNull();
        // Owner 21 Nov: the sentence sits ABOVE the box (attached to its top), never as a line under the status row; the chip keeps a caution glyph.
        const box = document.querySelector('.composer-surface')!;
        expect(line!.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(chip.querySelector('[data-mode-caution-glyph]')).not.toBeNull();
        expect(line!.className).not.toMatch(/bg-danger/);
        expect(line).toHaveTextContent(MENU_DANGER.bypass);
      } else { expect(line).toBeNull(); expect(chip.querySelector('[data-mode-caution-glyph]')).toBeNull(); }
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
      const inMore = (MODE_MENU.extra as readonly string[]).includes(id);
      if (inMore) await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
      const item = screen.getAllByRole('menuitemcheckbox').find((i) => i.textContent?.startsWith(info(id).label))!;
      expect(item).toBeDefined();
      // IDX-1183 R3-34: the mode menu is one line. Bars and the red Bypass label left this menu; the icon and the word stay.
      expect(item.querySelector('[data-mode-bars]')).toBeNull();
      expect(painted(item)).not.toMatch(/danger/);
      expectIcon(item, id, 'mode menu row');
      expect(item).toHaveAttribute('aria-checked', 'true');
    });

    it(`${id}: sidebar chat row, sidebar project row and the header ModeChip`, () => {
      usePrefs.setState({ ...DEFAULT_PREFS });
      const named = id !== 'ask' && id !== modeForProject(null);
      const session = makeSession({ id: 'r1', title: 'Row', lastEventAt: Date.now(), lastActivityAt: Date.now(), permissionMode: id });
      const { unmount } = renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles, sessions: { r1: session } } });
      const chatBadge = document.querySelector('[data-chat-row] [data-mode-badge]');
      if (!named) expect(chatBadge, 'sidebar chat row').toBeNull();
      else {
        expectTone(chatBadge!, id, 'sidebar chat row');
        expectIcon(chatBadge!, id, 'sidebar chat row');
        expect(chatBadge!.className).not.toMatch(/danger/);
      }
      unmount();
      // Project row: badged when the project starts chats in a mode other than New chat does (Bypass always).
      const project = makeProject({ id: 'p9', name: 'Alpha' });
      usePrefs.setState({ ...DEFAULT_PREFS, modeByProject: { p9: id }, bypassConfirmed: { p9: true } });
      const second = renderWithIdx(<ProjectName project={project} />, { state: { projects: { p9: project } } });
      const pbadge = document.querySelector('[data-mode-badge]');
      if (!named) expect(pbadge).toBeNull();
      else {
        expectTone(pbadge!, id, 'sidebar project row');
        expectIcon(pbadge!, id, 'sidebar project row');
        expect(pbadge).toHaveAttribute('title', GLOSSARY.chip.mode(info(id).label, id));
        expect(pbadge).toHaveAttribute('aria-label', `Permission mode: ${info(id).label}. ${info(id).description}`);
        expect(pbadge!.querySelector('[data-mode-bars]')).toBeNull();
      }
      second.unmount();
      // Header chip (mounted by the header lane): quiet modes draw nothing; Auto and Bypass are the same ink chip.
      renderWithIdx(<ModeChip mode={id} />);
      const header = screen.queryByTestId('mode-chip');
      if (info(id).step < 3) expect(header).toBeNull();
      else {
        expectTone(header!, id, 'header mode chip');
        expectIcon(header!, id, 'header mode chip');
        expect(header!.querySelector('[data-mode-bars]')).toBeNull();
        expect(header).toHaveTextContent(GLOSSARY.chip.mode(info(id).label, id));
      }
    });
  }

  it('IDX-1190: Bypass is a once-only notice, not a red band, and the box keeps a neutral edge', async () => {
    const { user, unmount } = renderWithIdx(<BypassNotice onGotIt={() => undefined} onDismiss={() => usePrefs.getState().update({ bypassNoticeDismissed: true })} />);
    const line = document.querySelector('[data-bypass-notice]')!;
    expect(line).toHaveAttribute('role', 'note'); // a notice attached to the top of the box, not a band
    expect(line.className).not.toMatch(/bg-danger/);
    expect(line).toHaveTextContent(MENU_DANGER.bypass);
    expect(screen.getByRole('button', { name: 'Got it' })).toBeInTheDocument();
    expect(screen.getByTestId('bypass-notice-off')).toHaveTextContent("Don't show again");
    await user.click(screen.getByTestId('bypass-notice-off'));
    expect(usePrefs.getState().bypassNoticeDismissed).toBe(true);
    unmount();
    renderWithIdx(<Composer />, { client: host(), state: chat('bypass') });
    expect(await screen.findByRole('form', { name: 'Composer' })).not.toHaveAttribute('data-mode', 'bypass');
    expect(document.querySelector('[data-bypass-notice]')).toBeNull();
    document.body.innerHTML = '';
    usePrefs.setState({ ...DEFAULT_PREFS, bypassNoticeDismissed: false });
    (await import('./Composer')).resetBypassNoticeForTests(); // a new app session
    renderWithIdx(<Composer />, { client: host(), state: chat('bypass') });
    expect(document.querySelector('[data-bypass-notice]')).not.toBeNull();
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
  'composer/BypassConfirm.tsx': 'once-only notice + confirmation (this file)',
  'sidebar/marks.tsx': 'sidebar chat + project badge (this file)',
  'sidebar/rowDetail.ts': 'badge rule (this file, sidebar/previewLine.test.ts)',
  'chat/ModeChip.tsx': 'header chip (this file)',
  'ui/ModeGlyph.tsx': 'the shared colour classes and bars (this file)',
  'settings/TrustSettings.tsx': 'Settings Trust tabs (settings/TrustSettings.test.tsx)',
  'ui/Tabs.tsx': 'the red Bypass tab (settings/TrustSettings.test.tsx)',
  'ui/DropdownMenu.tsx': 'caution row = danger (this file)',
  'composer/modeIcons.ts': 'mode icon table (this file)',
  // These read a mode to do something else; they paint no mode colour of their own.
  'composer/Composer.tsx': 'mounts BypassNotice once; Shift+Tab note is text',
  'store/cliSwitch.ts': 'a text note about a mode change',
  'store/modes.ts': 'mode memory (no drawing)',
  'sidebar/ProjectRow.tsx': 'mounts ModeBadge',
  'sidebar/SessionRow.tsx': 'mounts ModeBadge',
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
    for (const f of ['composer/Pickers.tsx', 'chat/ModeChip.tsx', 'ui/ModeGlyph.tsx', 'composer/BypassConfirm.tsx', 'settings/TrustSettings.tsx']) {
      const src = readFileSync(join(SRC, f), 'utf8');
      const hits = [...src.matchAll(/(?:text|bg|border)-(?:attn(?:-[a-z]+)?|warning(?:-[a-z]+)?|info(?:-[a-z]+)?|status-approval)\b/g)].map((m) => m[0]);
      // Pickers.tsx keeps one `warning-foreground`: the metered-account chip (lane S moves it), which is not a mode.
      expect(hits.filter((h) => !(f === 'composer/Pickers.tsx' && h === 'text-warning-foreground')), f).toEqual([]);
    }
  });
});

describe('Run without asking: the sentence shows once per chat in a session, then lives in the chip (owner 21 Nov)', () => {
  it('Got it folds it; the same chat does not show it again; choosing the mode again re-arms it', async () => {
    const { bypassNoticeDue, settleBypassNotice, rearmBypassNotice, resetBypassNoticeForTests } = await import('./Composer');
    resetBypassNoticeForTests();
    expect(bypassNoticeDue('s1')).toBe(true);
    settleBypassNotice('s1');
    expect(bypassNoticeDue('s1')).toBe(false);
    expect(bypassNoticeDue('s2')).toBe(true);
    rearmBypassNotice('s1');
    expect(bypassNoticeDue('s1')).toBe(true);
  });
  it('IDX-1259: New chat opened in Run without asking shows no sentence; choosing the mode there shows it once', async () => {
    const { resetBypassNoticeForTests } = await import('./Composer');
    resetBypassNoticeForTests();
    usePrefs.setState({ ...DEFAULT_PREFS, bypassNoticeDismissed: false });
    const draft = { ...chat('bypass'), activeSessionByProject: {}, sessions: {}, messages: {}, live: {} };
    const { store } = renderWithIdx(<Composer />, { client: host(), state: draft as never });
    await screen.findByRole('form', { name: 'Composer' });
    expect(document.querySelector('[data-bypass-notice]')).toBeNull();
    act(() => store.setState((s) => ({ draft: { ...s.draft, mode: 'ask' } })));
    act(() => store.setState((s) => ({ draft: { ...s.draft, mode: 'bypass' } })));
    expect(document.querySelector('[data-bypass-notice]')).not.toBeNull();
    document.body.innerHTML = '';
  });
  it('in the composer: Got it removes the notice and the chip keeps its caution', async () => {
    const { resetBypassNoticeForTests } = await import('./Composer');
    resetBypassNoticeForTests();
    usePrefs.setState({ ...DEFAULT_PREFS, bypassNoticeDismissed: false });
    const { user } = renderWithIdx(<Composer />, { client: host(), state: chat('bypass') });
    await user.click(await screen.findByTestId('bypass-got-it'));
    expect(document.querySelector('[data-bypass-notice]')).toBeNull();
    expect(document.querySelector('[data-picker="mode"] [data-mode-caution-glyph]')).not.toBeNull();
    document.body.innerHTML = '';
  });
});
