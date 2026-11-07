import { AGENT_ACTIVITY, ATTENTION, BACKGROUND_REPLY, LONG_REPLY, RESTART_RESUME, SHELL_MODE, VIM_COMPOSER, TERMINAL, TERMINAL_COPY_ON_SELECT, OPEN_MODE, NEW_CHAT_CLI, AGENT_CHOICE_LABEL, CHAT_WIDTH, CHAT_WIDTH_IDS, DETAIL_LEVEL, DETAIL_LEVEL_IDS, DATA_REMOVAL, INTERRUPT, DISPLAY, DISPLAY_SIZE_IDS, type DisplaySizeId, PERMISSIONS, QUIET_FILES, TRUST, SHORTCUT_LEARNING, shortcutInfo, type ShortcutId, type EditorChoice, PHONE_ACCESS, PHONE_REMOTE, type PhoneAccessDefault, LAYOUT, editorLabel, PRODUCT_NAME, SANDBOX_CLEANUP_CHOICES, SANDBOX_CLEANUP_COPY, SHORTCUTS, SHORTCUT_SCOPE_LABELS, type ShortcutScope, SIDEBAR_NAV, keysFor, WORKING_RULES, INTEL_POINTERS, TURN_USAGE, MODEL_MENU, CLI_MARK, KEEP_AWAKE, type KeepAwakeMode, LABS, TIME_LEDGER, type AgentChoice, SIMPLER, RECAP, SUGGEST, resolveRecapMinutes, USAGE_PAGE } from '#config';
import { CliMark } from '../ui/CliMark';
import { openShortcutsGuide } from '../keys/guideStore';
import { muteShortcut, resetShortcutHints } from '../keys/hints';
import { useLearn } from '../keys/learnStore';
import { loadShellSettings, saveShellSettings, useShellSettings } from '../composer/shellMode';
import { loadVimSettings, saveVimSettings, useVimSettings } from '../composer/vimSettings';
import { About, Notices } from './About';
import { ArchiveSettings } from './Archive';
import { ClaudeCodePath } from './ClaudeCodePath';
import { GeminiCliPath } from './GeminiCliPath';
import { GrokCliPath, GrokClaudeSetupRow, GrokStartRows } from './GrokCliPath';
import { KimiSettingsRows } from './KimiSettings';
import { OpenCodeSettingsRows } from './OpenCodeSettings';
import { DshSettings } from './DshSettings';

import { Connections } from './Connections';
import { PhoneSettings } from './PhoneSettings';
import { DataPrivacy } from './DataPrivacy';
import { Diagnostics } from './Diagnostics';
import { TimeView } from './TimeView';
import { UsagePage } from './UsagePage';
import { Advanced, Card, Row, StackContext } from './parts';
import { RunShellSettings } from './RunShellSettings';
import { ApprovalRows } from './ApprovalSettings';
import { BypassHeldList } from './BypassHeldList';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { PermissionsCenter } from './Permissions';
import { AllowRules, TrustLevelRow } from './TrustSettings';
import { FilesChanged } from './OtherFiles';
import { Accounts } from './Accounts';
import { IntelSettings } from './IntelSettings';
import { SharedInstructions } from './SharedInstructions';
import { LabsSettings } from './LabsSettings';
import { WorkingRules } from './WorkingRules';
import { FileOpenSettings, LinkSettings } from './LinkSettings';
import { BrowserSettings } from './BrowserSettings';
import { TuningSettings } from './TuningSettings';
import { ChatListSettings } from './ChatListSettings';
import { SidebarSettings, SimplerSidebarRows } from './SidebarSettings';
import { SpendSettings } from './SpendSettings';
import { UsageStripSetting } from './UsageStripSetting';
import { SettingsReset } from './SettingsReset';
import { useRevealOnPage } from './reveal';
import { EndOfTurnSettings } from './EndOfTurnSettings';
import { RecapSettings } from './RecapSettings';
import { ObserverSettings } from './ObserverSettings';
import { ChevronDown, ChevronRight, Monitor, Moon, Sun, UserRound } from 'lucide-react';

import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react';
import { useElementWidth, useNarrowerThan } from '../lib/useElementWidth';
import { preload, type UpdateStatus } from '../host/preload';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useEditor, useInstalledEditors } from '../lib/editor';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useLab, useSimpler } from '../store/labs';

import { groupTabs, simplerGroupOf } from './SettingsNav';
import { PrefRow } from './BrowserSettings';
import { modeForProject } from '../store/modes';
import { loadClaudeDefaults, useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { type ThemePreference, useTheme } from '../theme/theme';
import { Button, DropdownMenu, Kbd, Segmented, Switch, Tabs, toast } from '../ui';


/** Host setting (ticket 191): never by default. When a number is chosen the host archives (never deletes) sandboxes idle that long at startup. */
function SandboxCleanup() {
  const client = useClient();
  const C = SANDBOX_CLEANUP_COPY;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const saved = settings.data?.sandboxCleanupDays ?? 0;
  const label = (d: number) => (d === 0 ? C.never : `${d} days`);
  const choices = SANDBOX_CLEANUP_CHOICES.includes(saved) ? SANDBOX_CLEANUP_CHOICES : [...SANDBOX_CLEANUP_CHOICES, saved].sort((x, y) => x - y);
  const choose = (days: number) => {
    if (days === saved) return;
    void client.call('settings.set', { sandboxCleanupDays: days }).then(settings.retry, (e: unknown) => {
      toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <Row label={C.label} description={saved === 0 ? C.neverHelp : C.daysHelp(saved)}>
      <DropdownMenu label={C.label} align="end"
        entries={choices.map((d) => ({ kind: 'item' as const, id: String(d), label: label(d), checked: d === saved, onSelect: () => choose(d) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" disabled={settings.status !== 'ready'}
          aria-label={`${C.label}: ${label(saved)}`}>{label(saved)}<ChevronDown /></Button>} />
    </Row>
  );
}

/** ticket 342: the running sub-agent progress line (on by default); the cost is said in plain words. */
function AgentProgressLines() {
  const client = useClient();
  const C = AGENT_ACTIVITY.progressSummaries;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.agentProgressSummaries !== false;
  return (
    <Row label={C.label} description={C.description}>
      <Switch aria-label={C.label} checked={on} disabled={settings.status !== 'ready'}
        onChange={(e) => {
          void client.call('settings.set', { agentProgressSummaries: e.target.checked }).then(settings.retry, (err: unknown) => {
            toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
          });
        }} />
    </Row>
  );
}

/** ticket 357: `!` shell mode in the message box (on by default). The host refuses a command while it is off. */
function ShellModeRow() {
  const client = useClient();
  const C = SHELL_MODE.copy;
  const on = useShellSettings((s) => s.enabled);
  const loaded = useShellSettings((s) => s.loaded);
  useEffect(() => { void loadShellSettings(client); }, [client]);
  return (
    <Row label={C.settingLabel} description={C.settingDescription}>
      <Switch aria-label={C.settingLabel} checked={on} disabled={!loaded}
        onChange={(e) => {
          void saveShellSettings(client, { shellMode: e.target.checked }).then((saved) => {
            if (!saved) toast({ title: "Setting wasn't saved", tone: 'error' });
          });
        }} />
    </Row>
  );
}

/** Ticket 359: vim keys in the message box. Off until turned on, because it changes what typing does. */
function VimComposerRow() {
  const client = useClient();
  const C = VIM_COMPOSER.copy;
  const on = useVimSettings((s) => s.enabled);
  const loaded = useVimSettings((s) => s.loaded);
  useEffect(() => { void loadVimSettings(client); }, [client]);
  const save = (composerVim: boolean) => {
    void saveVimSettings(client, composerVim).then((saved) => {
      if (!saved) toast({ title: "Setting wasn't saved", tone: 'error' });
    });
  };
  return (
    <Row label={C.settingLabel} description={C.settingDescription}>
      <div className="flex items-center gap-2">
        <Button size="xs" variant="outline" data-action="reset-composer-vim" disabled={!loaded || !on} onClick={() => save(false)}>{C.reset}</Button>
        <Switch aria-label={C.settingLabel} checked={on} disabled={!loaded} onChange={(e) => save(e.target.checked)} />
      </div>
    </Row>
  );
}

/**
 * ticket 416 / ticket 636: "Notify when a chat needs me" (on by default), "Notify when a chat finishes" (off by default, with Reset) and the
 * optional sound (off by default). A notification is only for a chat he is not looking at; macOS Do Not Disturb silences it and its
 * sound. The Dock badge and the Needs you list always show and never count a finished reply.
 */
function NotifyRows() {
  const client = useClient();
  const C = ATTENTION.copy;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.notifyAttention ?? true;
  const finished = settings.data?.notifyFinished ?? false;
  const sound = settings.data?.notifySound ?? false;
  const save = (patch: { notifyAttention?: boolean; notifySound?: boolean; notifyFinished?: boolean }) => {
    void client.call('settings.set', patch).then(settings.retry, (err: unknown) => {
      toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
    });
  };
  return (
    <>
      <Row label={C.settingLabel} description={<span className="sr-only">{C.settingHelp}</span>}>
        <Switch aria-label={C.settingLabel} checked={on} disabled={settings.status !== 'ready'} onChange={(e) => save({ notifyAttention: e.target.checked })} />
      </Row>
      <Row label={C.finishedLabel} description={<span className="sr-only">{C.finishedHelp}</span>}>
        <div className="flex items-center gap-2">
          {finished ? <Button size="xs" variant="outline" data-action="reset-notify-finished" disabled={settings.status !== 'ready'} onClick={() => save({ notifyFinished: false })}>{C.finishedReset}</Button> : null}
          <Switch aria-label={C.finishedLabel} checked={finished} disabled={settings.status !== 'ready' || !on} onChange={(e) => save({ notifyFinished: e.target.checked })} />
        </div>
      </Row>
      <Row label={C.soundLabel} description={<span className="sr-only">{C.soundHelp}</span>}>
        <Switch aria-label={C.soundLabel} checked={sound} disabled={settings.status !== 'ready' || !on} onChange={(e) => save({ notifySound: e.target.checked })} />
      </Row>
    </>
  );
}

/**
 * ticket 699: "Keep the Mac awake while chats work": Always / On power adapter only (default) / Never, stored by the host (`keepAwake`) with its
 * own Reset. The host decides when work runs; desktop main holds the power blocker. A manual sleep and a closed MacBook lid still sleep the Mac.
 */
function KeepAwakeRow() {
  const client = useClient();
  const C = KEEP_AWAKE.copy;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [picked, setPicked] = useState<KeepAwakeMode | null>(null);
  const current: KeepAwakeMode = picked ?? settings.data?.keepAwake ?? KEEP_AWAKE.defaultMode;
  const save = (v: KeepAwakeMode) => {
    setPicked(v);
    void client.call('settings.set', { keepAwake: v }).then(settings.retry, (e: unknown) => {
      setPicked(null);
      toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <Row label={C.label} description={C.help}>
      <div className="flex items-center gap-2">
        {current !== KEEP_AWAKE.defaultMode ? <Button size="xs" variant="outline" data-action="reset-keep-awake" disabled={settings.status !== 'ready'} onClick={() => save(KEEP_AWAKE.defaultMode)}>{C.reset}</Button> : null}
        <DropdownMenu label={C.label} align="end"
          entries={KEEP_AWAKE.modes.map((v) => ({ kind: 'item', id: v, label: C.modeLabels[v], checked: v === current, onSelect: () => { if (v !== current) save(v); } }))}
          trigger={(p) => <Button {...p} variant="outline" size="sm" data-keep-awake-mode={current} disabled={settings.status === 'loading' && !settings.data}
            aria-label={`${C.label}: ${C.modeLabels[current]}`}>{C.modeLabels[current]}<ChevronDown /></Button>} />
      </div>
    </Row>
  );
}

/**
 * ticket 422: "Auto-continue interrupted work after restart" (off by default) and a per-project override (Follow / On / Off). Only chats that
 * were WORKING are continued; a chat waiting for an approval or an answer never is; Bypass/Auto chats need their project set to On.
 */
function AutoContinueRows() {
  const client = useClient();
  const C = RESTART_RESUME.setting;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const all = useIdx((s) => s.projects);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, C.maxProjects), [all, C.maxProjects]);
  const on = settings.data?.autoContinueInterrupted ?? false;
  const by = settings.data?.autoContinueByProject ?? {};
  const save = (patch: { autoContinueInterrupted?: boolean; autoContinueByProject?: Record<string, boolean> }) => {
    void client.call('settings.set', patch).then(settings.retry, (err: unknown) => {
      toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
    });
  };
  const choose = (projectId: string, v: string) => {
    const next = { ...by };
    if (v === 'follow') delete next[projectId]; else next[projectId] = v === 'on';
    save({ autoContinueByProject: next });
  };
  return (
    <>
      <Row label={C.label} description={C.description}>
        <Switch aria-label={C.label} checked={on} disabled={settings.status !== 'ready'} onChange={(e) => save({ autoContinueInterrupted: e.target.checked })} />
      </Row>
      {projects.length > 0 ? (
        <Row label={C.perProject} description={C.perProjectHelp}>
          <div data-testid="auto-continue-projects" className="flex flex-col gap-2">
            {projects.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-sm">{p.name}</span>
                <Tabs label={`${C.projectLabel}: ${p.name}`} value={by[p.id] === undefined ? 'follow' : by[p.id] ? 'on' : 'off'} onValueChange={(v) => choose(p.id, v)}
                  items={[{ value: 'follow', label: C.follow }, { value: 'on', label: C.on }, { value: 'off', label: C.off }]} />
              </div>
            ))}
          </div>
        </Row>
      ) : null}
    </>
  );
}

/** ticket 191: the empty-chat tidy-up (blank chats that never got a message), off by default. */
function TidyEmptyChats() {
  const client = useClient();
  const C = SANDBOX_CLEANUP_COPY;
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.tidyEmptyChats ?? false;
  return (
    <Row label={C.tidyLabel} description={C.tidyHelp}>
      <Switch aria-label={C.tidyLabel} checked={on} disabled={settings.status !== 'ready'}
        onChange={(e) => {
          void client.call('settings.set', { tidyEmptyChats: e.target.checked }).then(settings.retry, (err: unknown) => {
            toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
          });
        }} />
    </Row>
  );
}

/**
 * ticket 63: phone access (Claude Code Remote Control) for new chats. "Follow Claude Code" = the user's own
 * `remoteControlAtStartup` (~/.claude/settings.json), shown in the label; a chat's header menu can still switch it.
 */
function PhoneAccessDefaultRow() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const claude = useClaudeDefaults((d) => d.defaults);
  useEffect(() => { void loadClaudeDefaults(client); }, [client]);
  const [picked, setPicked] = useState<PhoneAccessDefault | null>(null);
  const current: PhoneAccessDefault = picked ?? settings.data?.phoneAccessDefault ?? PHONE_ACCESS.defaultChoice;
  const follow = `Follow Claude Code${claude ? ` (${claude.remoteControlAtStartup ? 'on' : 'off'})` : ''}`;
  const labels: Record<PhoneAccessDefault, string> = { 'follow-claude': follow, on: 'On', off: 'Off' };
  const choose = (v: PhoneAccessDefault) => {
    if (v === current) return;
    setPicked(v);
    void client.call('settings.set', { phoneAccessDefault: v }).then(settings.retry, (e: unknown) => {
      setPicked(null);
      toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <Row label="Phone access for new chats" description="Off by default. Turn it on for one chat from its header (Continue on phone) to follow and answer it from the Claude app.">
      <DropdownMenu label="Phone access for new chats" align="end"
        entries={PHONE_ACCESS.defaults.map((v) => ({ kind: 'item', id: v, label: labels[v], checked: v === current, onSelect: () => choose(v) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" disabled={settings.status === 'loading' && !settings.data}
          aria-label={`Phone access for new chats: ${labels[current]}`}>{labels[current]}<ChevronDown /></Button>} />
    </Row>
  );
}

/** "Open in…" everywhere (files, diff, strip): the editors found on this Mac plus the macOS default app (audit D4). */
function DefaultEditor() {
  const prefs = usePrefs();
  const editor = useEditor();
  const installed = useInstalledEditors((s) => s.list);
  const choices: EditorChoice[] = [...(installed ?? []), 'default'];
  return (
    <Row label="Open files in" description={installed && installed.length === 0 ? 'No supported editor found; files open in their default app.' : 'Used by every Open in… button.'}>
      <DropdownMenu label="Open files in" align="end"
        entries={choices.map((c) => ({ kind: 'item', id: c, label: editorLabel(c), checked: c === editor.choice, onSelect: () => prefs.update({ editor: c }) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`Open files in: ${editor.label}`}>{editor.label}<ChevronDown /></Button>} />
    </Row>
  );
}

function Permissions() {
  const h = 'section-title';
  return (
    <>
      <Card>
        <TrustLevelRow />
        <ApprovalRows />
      </Card>
      <section className="flex flex-col gap-2" data-settings-section="bypass-held"><h2 className={h}>{BYPASS_HELD.copy.section}</h2><BypassHeldList /></section>
      <section className="flex flex-col gap-2"><h2 className={h}>Always allowed</h2><AllowRules /></section>
      <section className="flex flex-col gap-2"><h2 className={h}>{QUIET_FILES.copy.section}</h2><FilesChanged /></section>
      <section className="flex flex-col gap-2"><h2 className={h}>{PERMISSIONS.section}</h2><PermissionsCenter /></section>
    </>
  );
}

/** ticket 471 (D4): the CLI a new chat opens on: the one last used (default), or always one CLI. A project can pin its own from its menu. */
function NewChatCli() {
  const prefs = usePrefs();
  // One catalogue: every tool the app can run, including Kimi, OpenCode and DeepSeek Harness. The account switch still decides whether a chat can start.
  const offered = NEW_CHAT_CLI.ids;
  const label = (id: typeof NEW_CHAT_CLI.ids[number]) => (id === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[id]);
  return (
    <Row label={NEW_CHAT_CLI.label} description={<span className="sr-only">{NEW_CHAT_CLI.hint}</span>}>
      <DropdownMenu label={NEW_CHAT_CLI.label} align="end"
        entries={offered.map((id) => ({ kind: 'item', id, label: label(id), checked: id === prefs.newChatCli, onSelect: () => prefs.update({ newChatCli: id }) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${NEW_CHAT_CLI.label}: ${label(prefs.newChatCli)}`}>{label(prefs.newChatCli)}<ChevronDown /></Button>} />
    </Row>
  );
}

function General() {
  const prefs = usePrefs();
  return (
    <Card>
      <NewChatCli />
      {/* ticket 115: a project can override this from its chat menu; ⌥⌘T always opens a terminal. */}
      <Row label={OPEN_MODE.copy.section} description={<span className="sr-only">{OPEN_MODE.copy.settingsHint}</span>}>
        <Tabs label={OPEN_MODE.copy.section} value={prefs.chatSurface} onValueChange={(v) => prefs.update({ chatSurface: v, chatSurfaceChosen: true })}
          items={OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }))} />
      </Row>
      <Row label="Claude terminals after a restart" description="Resume each chat when its terminal is first shown, or offer Resume.">
        <Tabs label="Claude terminals after a restart" value={prefs.autoResumeClaude ? 'resume' : 'ask'} onValueChange={(v) => prefs.update({ autoResumeClaude: v === 'resume' })}
          items={[{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }]} />
      </Row>
      {/* ticket 316 */}
      <Row label={TERMINAL.scrollbackCopy.label} description={TERMINAL.scrollbackCopy.description}>
        <Tabs label={TERMINAL.scrollbackCopy.label} value={String(prefs.terminalScrollback)} onValueChange={(v) => prefs.update({ terminalScrollback: Number(v) })}
          items={TERMINAL.scrollbackChoices.map((n) => ({ value: String(n), label: n.toLocaleString('en-US') }))} />
      </Row>
      <Row label={TERMINAL_COPY_ON_SELECT.label} description={TERMINAL_COPY_ON_SELECT.description}>
        <Switch aria-label={TERMINAL_COPY_ON_SELECT.label} checked={prefs.terminalCopyOnSelect} onChange={(e) => prefs.update({ terminalCopyOnSelect: e.target.checked })} />
      </Row>
      {/* ticket 541 */}
      <RunShellSettings />
      <Row label={CHAT_WIDTH.copy.section} description={CHAT_WIDTH.copy.settingsHint}>
        <Tabs label={CHAT_WIDTH.copy.section} value={prefs.chatWidth} onValueChange={(v) => prefs.update({ chatWidth: v })}
          items={CHAT_WIDTH_IDS.map((id) => ({ value: id, label: CHAT_WIDTH.labels[id] }))} />
        {prefs.chatWidth !== CHAT_WIDTH.default ? <Button variant="outline" size="sm" onClick={() => prefs.update({ chatWidth: CHAT_WIDTH.default })}>{CHAT_WIDTH.resetLabel}</Button> : null}
      </Row>
      <Row label={DETAIL_LEVEL.copy.section} description={DETAIL_LEVEL.copy.settingsHint}>
        <Tabs label={DETAIL_LEVEL.copy.section} value={prefs.detailLevel} onValueChange={(v) => prefs.update({ detailLevel: v })}
          items={DETAIL_LEVEL_IDS.map((id) => ({ value: id, label: DETAIL_LEVEL.labels[id] }))} />
      </Row>
      {/* ticket 926: a reply from background work is shown open, as normal text. */}
      <Row label={BACKGROUND_REPLY.setting.label} description={BACKGROUND_REPLY.setting.description}>
        <Switch aria-label={BACKGROUND_REPLY.setting.label} checked={prefs.openBackgroundReplies} onChange={(e) => prefs.update({ openBackgroundReplies: e.target.checked })} />
      </Row>
      {/* ticket 940: an answer shows in full; only a very large one folds. */}
      <Row label={LONG_REPLY.setting.label} description={LONG_REPLY.setting.description}>
        <Switch aria-label={LONG_REPLY.setting.label} checked={prefs.showLongAnswersInFull} onChange={(e) => prefs.update({ showLongAnswersInFull: e.target.checked })} />
      </Row>
      {/* ticket 217 */}
      <Row label="Chat columns" description={`On a wide window, show 2 or 3 chats of a project side by side. A column is only shown while it stays at least ${LAYOUT.columns.minWidth} px wide; narrower windows show one chat.`}>
        <Switch aria-label="Chat columns" checked={prefs.chatColumns} onChange={(e) => prefs.update({ chatColumns: e.target.checked })} />
      </Row>
      {/* ticket 383: the one layout choice: tabs at the top, or the sidebar alone. */}
      <Row label={SIDEBAR_NAV.copy.showTabs} description={SIDEBAR_NAV.copy.showTabsHint}>
        <Switch aria-label={SIDEBAR_NAV.copy.showTabs} checked={prefs.showProjectTabs} onChange={(e) => prefs.update({ showProjectTabs: e.target.checked, projectTabsChosen: true })} />
      </Row>
      {/* ticket 221 */}
      <Row label={INTERRUPT.setting.label} description={INTERRUPT.setting.description}>
        <Switch aria-label={INTERRUPT.setting.label} checked={prefs.stopWithSingleEsc} onChange={(e) => prefs.update({ stopWithSingleEsc: e.target.checked })} />
      </Row>
      <Row label="Chat header" description="The row above the transcript with the title, cost and chat menu.">
        <Switch aria-label="Chat header" checked={prefs.sessionHeader} onChange={(e) => prefs.update({ sessionHeader: e.target.checked })} />
      </Row>
      <Row label={TURN_USAGE.setting.label} description={TURN_USAGE.setting.description}>
        <Tabs label={TURN_USAGE.setting.label} value={prefs.showTurnUsage ? 'on' : 'off'} onValueChange={(v) => prefs.update({ showTurnUsage: v === 'on' })}
          items={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
        {prefs.showTurnUsage ? <Button variant="outline" size="sm" onClick={() => prefs.update({ showTurnUsage: false })}>{TURN_USAGE.setting.reset}</Button> : null}
      </Row>
      <Row label={MODEL_MENU.setting.label} description={MODEL_MENU.setting.description}>
        <Switch aria-label={MODEL_MENU.setting.label} checked={prefs.latestModelsFirst} onChange={(e) => prefs.update({ latestModelsFirst: e.target.checked })} />
      </Row>
      <Row label={SHORTCUT_LEARNING.copy.hintsLabel} description={SHORTCUT_LEARNING.copy.hintsDescription}>
        <Switch aria-label={SHORTCUT_LEARNING.copy.hintsLabel} checked={prefs.showShortcutHints} onChange={(e) => prefs.update({ showShortcutHints: e.target.checked })} />
      </Row>
      <Row label={SHORTCUT_LEARNING.copy.modeLabel} description={SHORTCUT_LEARNING.copy.modeDescription}>
        <Tabs label={SHORTCUT_LEARNING.copy.modeLabel} value={prefs.shortcutHintMode} onValueChange={(v) => prefs.update({ shortcutHintMode: v as 'normal' | 'relentless' })}
          items={SHORTCUT_LEARNING.hints.modeIds.map((id) => ({ value: id, label: SHORTCUT_LEARNING.copy.modeLabels[id] }))} />
        {prefs.shortcutHintMode !== SHORTCUT_LEARNING.hints.defaultMode ? <Button variant="outline" size="sm" onClick={() => prefs.update({ shortcutHintMode: SHORTCUT_LEARNING.hints.defaultMode })}>{SHORTCUT_LEARNING.copy.modeReset}</Button> : null}
      </Row>
      <Row label={SHORTCUT_LEARNING.copy.resetHints} description={SHORTCUT_LEARNING.copy.resetHintsDescription}>
        <Button size="sm" variant="outline" onClick={resetShortcutHints}>{SHORTCUT_LEARNING.copy.resetHints}</Button>
      </Row>
      <ClaudeCodePath />
      <GeminiCliPath />
      <GrokCliPath />
      <GrokClaudeSetupRow />
      <GrokStartRows />
      <KimiSettingsRows />
      <OpenCodeSettingsRows />
      <DshSettings />
      <PhoneAccessDefaultRow />
      <DefaultEditor />
      <FileOpenSettings />
      <LinkSettings />
      <BrowserSettings />
      <TuningSettings />
      <ChatListSettings />
      <SidebarSettings />
      <UsageStripSetting />
      <SpendSettings />
      <EndOfTurnSettings />
      <RecapSettings />
      <ObserverSettings />
      <AgentProgressLines />
      <ShellModeRow />
      <VimComposerRow />
      <SandboxCleanup />
      <NotifyRows />
      <KeepAwakeRow />
      <AutoContinueRows />
      <TidyEmptyChats />
    </Card>
  );
}

/**
 * ticket 737 (Simpler layout) Settings ▸ General: what most days need, then Advanced. Every row of the old General card is still here, on Chats or
 * Appearance, or under an Advanced fold, except the Chat header and Show usage of each turn switches (their stored values are kept; the header
 * shows, usage stays on hover). Shortcut hints are one switch; their style and Reset are under Advanced.
 */
function SimplerGeneral() {
  const prefs = usePrefs();
  return (
    <Card>
      <NewChatCli />
      <Row label={OPEN_MODE.copy.section} description={<span className="sr-only">{OPEN_MODE.copy.settingsHint}</span>}>
        <Tabs label={OPEN_MODE.copy.section} value={prefs.chatSurface} onValueChange={(v) => prefs.update({ chatSurface: v, chatSurfaceChosen: true })}
          items={OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }))} />
      </Row>
      <NotifyRows />
      <LinkSettings />
      <Advanced id="general">
        <KeepAwakeRow />
        <DefaultEditor />
        <Row label={SHORTCUT_LEARNING.copy.hintsLabel} description={SHORTCUT_LEARNING.copy.hintsDescription}>
          <Switch aria-label={SHORTCUT_LEARNING.copy.hintsLabel} checked={prefs.showShortcutHints} onChange={(e) => prefs.update({ showShortcutHints: e.target.checked })} />
        </Row>
        <Row label="Claude terminals after a restart" description="Resume each chat when its terminal is first shown, or offer Resume.">
          <Tabs label="Claude terminals after a restart" value={prefs.autoResumeClaude ? 'resume' : 'ask'} onValueChange={(v) => prefs.update({ autoResumeClaude: v === 'resume' })}
            items={[{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }]} />
        </Row>
        <Row label={TERMINAL.scrollbackCopy.label} description={TERMINAL.scrollbackCopy.description}>
          <Tabs label={TERMINAL.scrollbackCopy.label} value={String(prefs.terminalScrollback)} onValueChange={(v) => prefs.update({ terminalScrollback: Number(v) })}
            items={TERMINAL.scrollbackChoices.map((n) => ({ value: String(n), label: n.toLocaleString('en-US') }))} />
        </Row>
        <Row label={TERMINAL_COPY_ON_SELECT.label} description={TERMINAL_COPY_ON_SELECT.description}>
          <Switch aria-label={TERMINAL_COPY_ON_SELECT.label} checked={prefs.terminalCopyOnSelect} onChange={(e) => prefs.update({ terminalCopyOnSelect: e.target.checked })} />
        </Row>
        <Row label={MODEL_MENU.setting.label} description={MODEL_MENU.setting.description}>
          <Switch aria-label={MODEL_MENU.setting.label} checked={prefs.latestModelsFirst} onChange={(e) => prefs.update({ latestModelsFirst: e.target.checked })} />
        </Row>
        <Row label={SHORTCUT_LEARNING.copy.modeLabel} description={SHORTCUT_LEARNING.copy.modeDescription}>
          <Tabs label={SHORTCUT_LEARNING.copy.modeLabel} value={prefs.shortcutHintMode} onValueChange={(v) => prefs.update({ shortcutHintMode: v as 'normal' | 'relentless' })}
            items={SHORTCUT_LEARNING.hints.modeIds.map((id) => ({ value: id, label: SHORTCUT_LEARNING.copy.modeLabels[id] }))} />
          {prefs.shortcutHintMode !== SHORTCUT_LEARNING.hints.defaultMode ? <Button variant="outline" size="sm" onClick={() => prefs.update({ shortcutHintMode: SHORTCUT_LEARNING.hints.defaultMode })}>{SHORTCUT_LEARNING.copy.modeReset}</Button> : null}
        </Row>
        <Row label={SHORTCUT_LEARNING.copy.resetHints} description={SHORTCUT_LEARNING.copy.resetHintsDescription}>
          <Button size="sm" variant="outline" onClick={resetShortcutHints}>{SHORTCUT_LEARNING.copy.resetHints}</Button>
        </Row>
        <PhoneAccessDefaultRow />
        <FileOpenSettings />
        <BrowserSettings />
      <TuningSettings />
        <AgentProgressLines />
        <SandboxCleanup />
        <TidyEmptyChats />
        <AutoContinueRows />
      </Advanced>
    </Card>
  );
}

/** ticket 737 (Simpler layout) Settings ▸ Chats: the chat list, the recap and how a chat behaves; thresholds under Advanced. */
function SimplerChats() {
  const prefs = usePrefs();
  const { min, max } = RECAP.limits;
  return (
    <Card>
      <SimplerSidebarRows part="main" />
      <Row label={RECAP.copy.settingLabel} description={RECAP.copy.settingHelp}>
        <Switch aria-label={RECAP.copy.settingLabel} data-setting="recap" checked={prefs.recapOn} onChange={(e) => prefs.update({ recapOn: e.target.checked })} />
      </Row>
      <Row label={SUGGEST.copy.settingLabel} description={SUGGEST.copy.settingHelp}>
        <Switch aria-label={SUGGEST.copy.settingLabel} data-setting="new-chat-suggest" checked={prefs.newChatSuggest} onChange={(e) => prefs.update({ newChatSuggest: e.target.checked })} />
      </Row>
      <Row label={INTERRUPT.setting.label} description={INTERRUPT.setting.description}>
        <Switch aria-label={INTERRUPT.setting.label} checked={prefs.stopWithSingleEsc} onChange={(e) => prefs.update({ stopWithSingleEsc: e.target.checked })} />
      </Row>
      <VimComposerRow />
      <RunShellSettings bang />
      <Advanced id="chats">
        <ChatListSettings simpler />
        {prefs.recapOn ? (
          <PrefRow label={RECAP.copy.minutesLabel} help={RECAP.copy.minutesHelp} value={prefs.recapMinutes === null ? null : String(prefs.recapMinutes)} placeholder={String(RECAP.idleMinutes)}
            invalid={RECAP.copy.invalid(min, max)} resetLabel={RECAP.copy.reset}
            check={(v) => /^\d+$/.test(v.trim()) && resolveRecapMinutes(Number(v)) === Number(v)}
            onCommit={(v) => prefs.update({ recapMinutes: v === '' || Number(v) === RECAP.idleMinutes ? null : Number(v) })} onReset={() => prefs.update({ recapMinutes: null })} />
        ) : null}
        <EndOfTurnSettings />
        <ObserverSettings only={['stuck', 'loop']} />
        <SimplerSidebarRows part="advanced" />
      </Advanced>
    </Card>
  );
}

/**
 * ticket 737 (Simpler layout) Settings ▸ Appearance. ticket 935: the two choices most people come here for first (Display size, then the
 * colour scheme), then the chat layout rows (from General), then the CLI marks.
 */
function SimplerAppearance() {
  const prefs = usePrefs();
  return (
    <div className="flex flex-col gap-4">
      <DisplaySize />
      <ColorScheme />
      <section aria-label="Chat layout" className="flex flex-col gap-2">
        <h2 className="section-title">Chat layout</h2>
        <Card>
          <Row label={CHAT_WIDTH.copy.section} description={<span className="sr-only">{CHAT_WIDTH.copy.settingsHint}</span>}>
            <Tabs label={CHAT_WIDTH.copy.section} value={prefs.chatWidth} onValueChange={(v) => prefs.update({ chatWidth: v })}
              items={CHAT_WIDTH_IDS.map((id) => ({ value: id, label: CHAT_WIDTH.labels[id] }))} />
            {prefs.chatWidth !== CHAT_WIDTH.default ? <Button variant="outline" size="sm" onClick={() => prefs.update({ chatWidth: CHAT_WIDTH.default })}>{CHAT_WIDTH.resetLabel}</Button> : null}
          </Row>
          <Row label={DETAIL_LEVEL.copy.section} description={<span className="sr-only">{DETAIL_LEVEL.copy.settingsHint}</span>}>
            <Tabs label={DETAIL_LEVEL.copy.section} value={prefs.detailLevel} onValueChange={(v) => prefs.update({ detailLevel: v })}
              items={DETAIL_LEVEL_IDS.map((id) => ({ value: id, label: DETAIL_LEVEL.labels[id] }))} />
          </Row>
          {/* ticket 926: a reply from background work is shown open, as normal text. */}
          <Row label={BACKGROUND_REPLY.setting.label} description={<span className="sr-only">{BACKGROUND_REPLY.setting.description}</span>}>
            <Switch aria-label={BACKGROUND_REPLY.setting.label} checked={prefs.openBackgroundReplies} onChange={(e) => prefs.update({ openBackgroundReplies: e.target.checked })} />
          </Row>
          {/* ticket 940: an answer shows in full; only a very large one folds. */}
          <Row label={LONG_REPLY.setting.label} description={<span className="sr-only">{LONG_REPLY.setting.description}</span>}>
            <Switch aria-label={LONG_REPLY.setting.label} checked={prefs.showLongAnswersInFull} onChange={(e) => prefs.update({ showLongAnswersInFull: e.target.checked })} />
          </Row>
          <Row label="Chat columns" description={<span className="sr-only">{`On a wide window, show 2 or 3 chats of a project side by side. A column is only shown while it stays at least ${LAYOUT.columns.minWidth} px wide; narrower windows show one chat.`}</span>}>
            <Switch aria-label="Chat columns" checked={prefs.chatColumns} onChange={(e) => prefs.update({ chatColumns: e.target.checked })} />
          </Row>
          <Row label={SIDEBAR_NAV.copy.showTabs} description={<span className="sr-only">{SIDEBAR_NAV.copy.showTabsHint}</span>}>
            <Switch aria-label={SIDEBAR_NAV.copy.showTabs} checked={prefs.showProjectTabs} onChange={(e) => prefs.update({ showProjectTabs: e.target.checked, projectTabsChosen: true })} />
          </Row>
        </Card>
      </section>
      <CliMarkStyle />
    </div>
  );
}

/** ticket 737 (Simpler layout) Settings ▸ Accounts & CLIs: where each CLI is found (from General), then the accounts. Connections is the next tab. */
function SimplerAccounts() {
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="CLIs" className="flex flex-col gap-2">
        <h2 className="section-title">CLIs</h2>
        <p className="text-xs text-muted-foreground">Detect looks on your PATH. Type a path when one is not installed.</p>
        <Card>
          <ClaudeCodePath />
          <GeminiCliPath />
          <GrokCliPath />
          <GrokClaudeSetupRow />
          <GrokStartRows />
          <KimiSettingsRows />
          <OpenCodeSettingsRows />
      <DshSettings />
            </Card>
      </section>
      <Accounts />
    </div>
  );
}

const SCHEMES: { value: ThemePreference; label: string; icon: typeof Sun; preview: 'light' | 'dark' | null }[] = [
  { value: 'system', label: 'System', icon: Monitor, preview: null },
  { value: 'light', label: 'Light', icon: Sun, preview: 'light' },
  { value: 'dark', label: 'Dark', icon: Moon, preview: 'dark' },
];
/**
 * ticket 211: how big the whole window draws (text, rows, controls). Auto follows the window width. ticket 938 (audit c056): ONE row. It
 * was two rows of six buttons (everywhere, this window); a window's own size is set with ⌘+ / ⌘− and is only said here, with the way back.
 */
function DisplaySize() {
  const size = usePrefs((p) => p.displaySize);
  const byWindow = usePrefs((p) => p.displaySizeByWindow);
  const update = usePrefs((p) => p.update);
  const windowId = preload().windowId;
  const own = byWindow[windowId];
  const options = DISPLAY_SIZE_IDS.map((id) => ({ value: id, label: DISPLAY.labels[id] }));
  const clearOwn = () => { const rest = { ...byWindow }; delete rest[windowId]; update({ displaySizeByWindow: rest }); };
  const keys = `${formatShortcut(keysFor('view.zoomIn'))} / ${formatShortcut(keysFor('view.zoomOut'))}`;
  return (
    <section aria-label={DISPLAY.copy.section} className="flex flex-col gap-2">
      <h2 className="section-title">{DISPLAY.copy.section}</h2>
      <Card>
        <Row label={DISPLAY.copy.rowLabel} description={<span className="sr-only">{DISPLAY.copy.hint}</span>}>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <div className="flex items-center gap-2">
              <Segmented label="Display size" value={size} onValueChange={(v) => update({ displaySize: v as DisplaySizeId })} options={options} />
              {size !== DISPLAY.default ? <Button variant="outline" size="sm" onClick={() => update({ displaySize: DISPLAY.default })}>{DISPLAY.copy.reset}</Button> : null}
            </div>
            {own && own !== 'auto' ? (
              <p data-window-size className="flex flex-wrap items-center justify-end gap-x-2 text-xs text-muted-foreground">
                <span>{DISPLAY.copy.windowOwn(DISPLAY.labels[own], keys)}</span>
                <Button variant="ghost" size="xs" onClick={clearOwn}>{DISPLAY.copy.useEverywhere}</Button>
              </p>
            ) : null}
          </div>
        </Row>
      </Card>
    </section>
  );
}

/** ticket 712 / ticket 837: how the CLI marks draw: each CLI in its vendor's own colours (default) or monochrome. The words always name the CLI. */
function CliMarkStyle() {
  const colour = usePrefs((p) => p.cliMarkColour !== false);
  const update = usePrefs((p) => p.update);
  const C = CLI_MARK.copy;
  return (
    <section aria-label={C.section} className="flex flex-col gap-2">
      <h2 className="section-title">{C.section}</h2>
      <Card>
        <Row label={C.colourLabel} description={<span className="sr-only">{C.colourHelp}</span>}>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3">
            <span data-cli-mark-preview className="flex items-center gap-1">
              {(Object.keys(CLI_MARK.marks) as AgentChoice[]).map((a) => (
                <CliMark key={a} agent={a} always surface="panel" />
              ))}
            </span>
            <Segmented label={C.section} value={colour ? 'colour' : 'mono'} onValueChange={(v) => update({ cliMarkColour: v === 'colour' ? null : false })}
              options={[{ value: 'mono', label: C.mono }, { value: 'colour', label: C.colour }]} />
          </div>
        </Row>
      </Card>
    </section>
  );
}

/** Miniature transcript so a scheme reads as a window in both themes. Marks use the foreground, not a tint that disappears on dark. */
function SchemeMarks() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-5 items-center gap-1 border-b border-border px-2">
        <span className="size-1.5 rounded-full bg-foreground/35" />
        <span className="size-1.5 rounded-full bg-foreground/20" />
        <span className="size-1.5 rounded-full bg-foreground/20" />
      </div>
      <div className="flex flex-1 flex-col justify-center gap-1.5 px-3 py-2">
        <div className="h-1.5 w-2/5 rounded-sm bg-foreground/30" />
        <div className="h-1.5 w-4/5 rounded-sm bg-foreground/15" />
        <div className="h-1.5 w-1/2 self-end rounded-sm bg-foreground/40" />
        <div className="mt-1 flex h-4 items-center justify-end rounded-md border border-border px-1.5">
          <span className="h-1.5 w-6 rounded-full bg-primary" />
        </div>
      </div>
    </div>
  );
}

function ColorScheme() {
  const pref = useTheme((t) => t.preference);
  const set = useTheme((t) => t.setPreference);
  return (
    <section aria-label="Colour scheme" className="flex flex-col gap-2">
    <h2 className="section-title">Colour scheme</h2>
    <div role="radiogroup" aria-label="Colour scheme" className="flex flex-col gap-3">
      {pref === 'system' ? (
        <div className="flex h-24 overflow-hidden rounded-xl border border-border" data-scheme-preview="system">
          {(['light', 'dark'] as const).map((half) => (
            <div key={half} data-theme={half} className="flex min-w-0 flex-1 bg-card">
              <div className="w-14 bg-sidebar" />
              <SchemeMarks />
            </div>
          ))}
        </div>
      ) : (
        <div data-scheme-preview={pref} data-theme={pref} className="flex h-24 overflow-hidden rounded-xl border border-border bg-card">
          <div className="w-16 bg-sidebar" />
          <SchemeMarks />
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {SCHEMES.map((s) => (
          <label key={s.value} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', pref === s.value ? 'border-ring text-foreground' : 'border-border text-muted-foreground')}>
            <input type="radio" name="scheme" className="accent-primary" checked={pref === s.value} onChange={() => set(s.value)} aria-label={s.label} />
            <s.icon aria-hidden className="size-icon-sm" />{s.label}
          </label>
        ))}
      </div>
    </div>
    </section>
  );
}

function Appearance() {
  return (
    <div className="flex flex-col gap-6">
    <DisplaySize />
    <ColorScheme />
    <CliMarkStyle />
    </div>
  );
}

/** Every key in the app, from the one table in config.ts (the menu and the key handlers read the same rows). */
function Shortcuts() {
  const scopes = Object.keys(SHORTCUT_SCOPE_LABELS) as ShortcutScope[];
  return (
    <div className="flex flex-col gap-6">
      <div><Button variant="outline" onClick={() => openShortcutsGuide()}>{SHORTCUT_LEARNING.copy.openGuide}</Button></div>
      <Card><MutedHints /></Card>
      {scopes.map((scope) => (
        <section key={scope} className="flex flex-col gap-2">
          <h2 className="section-title">{SHORTCUT_SCOPE_LABELS[scope]}</h2>
          <Card>
            {SHORTCUTS.filter((s) => s.scope === scope).map((s) => (
              <Row key={s.id} label={s.label} compact>
                <div role="group" aria-label={s.label} className="flex shrink-0 items-center gap-1">
                  {s.keys.map((k) => <Kbd key={k} keys={k} />)}
                </div>
              </Row>
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}

const TITLES = { general: 'General', chats: 'Chats', permissions: TRUST.section, appearance: 'Appearance', profiles: 'Accounts', connections: 'Connections', phone: PHONE_REMOTE.copy.section, shortcuts: 'Shortcuts', archive: 'Archive', data: DATA_REMOVAL.copy.section, time: TIME_LEDGER.copy.viewTitle, usage: USAGE_PAGE.copy.title, diagnostics: 'Diagnostics', rules: WORKING_RULES.section, context: INTEL_POINTERS.section, instructions: SHARED_INSTRUCTIONS.section, labs: LABS.section, about: 'About', notices: 'Third-party notices' } as const;
const BODY = { general: General, chats: SimplerChats, permissions: Permissions, appearance: Appearance, profiles: Accounts, connections: Connections, phone: PhoneSettings, shortcuts: Shortcuts, archive: ArchiveSettings, data: DataPrivacy, time: TimeView, usage: UsagePage, diagnostics: Diagnostics, rules: WorkingRules, context: IntelSettings, instructions: SharedInstructions, labs: LabsSettings, about: About, notices: Notices } as const;

/** ticket 737 (Simpler layout): the pages that change shape in the nine-section layout. */
const SIMPLER_BODY: Partial<Record<keyof typeof BODY, ComponentType>> = { general: SimplerGeneral, chats: SimplerChats, appearance: SimplerAppearance, profiles: SimplerAccounts };

/** ticket 737 (Simpler layout): the tabs of a section that holds more than one page (Appearance | Shortcuts, About | Diagnostics | Labs, …). */
function GroupTabs({ section }: { section: keyof typeof BODY }) {
  const actions = useActions();
  const group = simplerGroupOf(section);
  const usageOn = useLab(USAGE_PAGE.labId).state !== 'off';
  if (section === 'notices' || section === 'time' || group.holds.length < 2) return null;
  const tabs = groupTabs(group).filter((t) => t.id !== 'usage' || usageOn);
  const current = section;
  // One companion is a link, not a segmented control stretched across the page.
  if (tabs.length === 1) {
    const only = tabs[0]!;
    const target = only.id === current ? group.id : only.id;
    const label = only.id === current ? group.label : only.label;
    return (
      <button type="button" className="inline-flex items-center gap-0.5 self-start text-sm text-muted-foreground hover:text-foreground" onClick={() => actions.openSettings(target)}>
        {label}
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    );
  }
  return <Tabs label={group.label} value={current} onValueChange={(v) => actions.openSettings(v as keyof typeof BODY)} items={tabs.map((t) => ({ value: t.id, label: t.label }))} />;
}

export function SettingsView() {
  const raw = useIdx((s) => s.settingsSection);
  const section = raw === 'archive' ? 'data' : raw;
  const Body = SIMPLER_BODY[section] ?? BODY[section];
  const group = simplerGroupOf(section);
  const title = group.id === section ? group.label : TITLES[section];
  const page = useRef<HTMLDivElement>(null);
  const stack = useNarrowerThan(page, LAYOUT.settingsSplitMinWidth);
  const outer = useRef<HTMLDivElement>(null);
  const outerWidth = useElementWidth(outer);
  // ticket 814: at 1800 CSS px and up the column is 1400 px. Narrower windows keep the settings-column token.
  const wide = outerWidth !== null && outerWidth >= LAYOUT.settingsWideMinWidth;
  // ticket 935: a setting chosen in search scrolls into view here, ringed.
  useRevealOnPage(page, outer, section);
  return (
    <div ref={outer} className="@container min-h-0 flex-1 overflow-y-auto">
      <div ref={page} data-settings-layout={stack ? 'stack' : 'split'} data-settings-wide={wide || undefined} style={wide ? { maxWidth: LAYOUT.settingsWideMaxWidth } : undefined} className={cn('mx-auto flex w-full flex-col gap-4 px-gutter pt-8 pb-16', wide ? 'max-w-none' : 'max-w-settings-column')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{title}</h1>
          <SettingsReset section={section} title={title} />
        </div>
        <GroupTabs section={section} />
        <StackContext.Provider value={stack}><Body /></StackContext.Provider>
      </div>
    </div>
  );
}

/** ticket 498: shortcuts the user asked not to be reminded about, each with a way back. */
function MutedHints() {
  const mutedMap = useLearn((l) => l.state.muted);
  const muted = Object.keys(mutedMap) as ShortcutId[];
  const C = SHORTCUT_LEARNING.copy;
  return (
    <Row label={C.mutedTitle} description={C.mutedDescription}>
      {muted.length === 0 ? <span data-testid="muted-none" className="text-sm text-muted-foreground">{C.mutedNone}</span> : (
        <ul data-testid="muted-hints" className="flex flex-col items-end gap-1">
          {muted.map((id) => (
            <li key={id} className="flex items-center gap-2 text-sm">
              <span>{shortcutInfo(id).label}</span>
              <Button size="xs" variant="outline" onClick={() => muteShortcut(id, false)}>{C.unmute}</Button>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}
