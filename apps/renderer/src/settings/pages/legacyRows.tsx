import { AGENT_ACTIVITY, AGENT_CHOICE_LABEL, ATTENTION, editorLabel, type EditorChoice, KEEP_AWAKE, type KeepAwakeMode, LAST_USED, NEW_CHAT_CLI, PHONE_ACCESS, type PhoneAccessDefault, RESTART_RESUME, SANDBOX_CLEANUP_CHOICES, SANDBOX_CLEANUP_COPY, SHORTCUT_LEARNING, shortcutInfo, type ShortcutId, VIM_COMPOSER } from '#config';
import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { loadVimSettings, saveVimSettings, useVimSettings } from '../../composer/vimSettings';
import { resetCliMemory } from '../../composer/cliMemory';
import { muteShortcut } from '../../keys/hints';
import { useLearn } from '../../keys/learnStore';
import { useEditor, useInstalledEditors } from '../../lib/editor';
import { useAsync } from '../../lib/useAsync';
import { agentOf } from '../../store/modes';
import { loadClaudeDefaults, useClaudeDefaults } from '../../store/claudeDefaults';
import { useClient, useIdx } from '../../store/context';
import { usePrefs } from '../../theme/prefs';
import { Button, DropdownMenu, Switch, Tabs, toast } from '../../ui';
import { Row } from '../parts';

/**
 * ticket 1165 (L0): the rows that lived inside SettingsView.tsx, moved here unchanged (moves only). Pages L1 / L2 convert them to `S/row/*`, one by one,
 * and delete each from this file as its replacement lands.
 */

/** Host setting (ticket 191): never by default. When a number is chosen the host archives (never deletes) sandboxes idle that long at startup. */
export function SandboxCleanup() {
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
export function AgentProgressLines() {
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

/** Ticket 359: vim keys in the message box. Off until turned on, because it changes what typing does. */
export function VimComposerRow() {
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
export function NotifyRows() {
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
      <Row label={C.settingLabel} description={C.settingHelp}>
        <Switch aria-label={C.settingLabel} checked={on} disabled={settings.status !== 'ready'} onChange={(e) => save({ notifyAttention: e.target.checked })} />
      </Row>
      <Row label={C.finishedLabel} description={C.finishedHelp}>
        <div className="flex items-center gap-2">
          {finished ? <Button size="xs" variant="outline" data-action="reset-notify-finished" disabled={settings.status !== 'ready'} onClick={() => save({ notifyFinished: false })}>{C.finishedReset}</Button> : null}
          <Switch aria-label={C.finishedLabel} checked={finished} disabled={settings.status !== 'ready' || !on} onChange={(e) => save({ notifyFinished: e.target.checked })} />
        </div>
      </Row>
      <Row label={C.soundLabel} description={C.soundHelp}>
        <Switch aria-label={C.soundLabel} checked={sound} disabled={settings.status !== 'ready' || !on} onChange={(e) => save({ notifySound: e.target.checked })} />
      </Row>
    </>
  );
}

/**
 * ticket 699: "Keep the Mac awake while chats work": Always / On power adapter only (default) / Never, stored by the host (`keepAwake`) with its
 * own Reset. The host decides when work runs; desktop main holds the power blocker. A manual sleep and a closed MacBook lid still sleep the Mac.
 */
export function KeepAwakeRow() {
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
export function AutoContinueRows() {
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
export function TidyEmptyChats() {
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
export function PhoneAccessDefaultRow() {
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
export function DefaultEditor() {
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

/** ticket 471 (D4): the CLI a new chat opens on: the one last used (default), or always one CLI. A project can pin its own from its menu. */
export function NewChatCli() {
  const prefs = usePrefs();
  // One catalogue: every tool the app can run, including Kimi, OpenCode and DeepSeek Harness. The account switch still decides whether a chat can start.
  const offered = NEW_CHAT_CLI.ids;
  const label = (id: typeof NEW_CHAT_CLI.ids[number]) => (id === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[id]);
  return (
    <Row label={NEW_CHAT_CLI.label} description={NEW_CHAT_CLI.hint}>
      <DropdownMenu label={NEW_CHAT_CLI.label} align="end"
        entries={offered.map((id) => ({ kind: 'item', id, label: label(id), checked: id === prefs.newChatCli, onSelect: () => prefs.update({ newChatCli: id }) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${NEW_CHAT_CLI.label}: ${label(prefs.newChatCli)}`}>{label(prefs.newChatCli)}<ChevronDown /></Button>} />
    </Row>
  );
}

/**
 * Ticket 1126: one reset per CLI. Clears what new chats remember for that CLI.
 * ticket 1176 (S1): one button that says what it does ("Reset a CLI…") opens the list of CLIs ("Reset Claude"); picking one asks inline, in the row, before it clears.
 */
export function CliMemoryReset() {
  const ids = NEW_CHAT_CLI.ids.filter((id) => id !== 'last' && id !== 'antigravity');
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState<(typeof ids)[number] | null>(null);
  return (
    <Row label={LAST_USED.reset} description={LAST_USED.resetHint}>
      {pending === null ? (
        <DropdownMenu label={LAST_USED.pick} align="end" open={menuOpen} onOpenChange={setMenuOpen}
          entries={menuOpen ? ids.map((id) => ({ kind: 'item', id, label: LAST_USED.resetOne(AGENT_CHOICE_LABEL[id]), onSelect: () => setPending(id) })) : []}
          trigger={(p) => <Button {...p} variant="outline" size="sm" data-testid="cli-memory-reset">{LAST_USED.pick}<ChevronDown /></Button>} />
      ) : (
        <div className="flex items-center gap-2" data-testid="cli-memory-confirm">
          <span className="text-sm text-muted-foreground">{LAST_USED.confirm(AGENT_CHOICE_LABEL[pending])}</span>
          <Button variant="outline" size="sm" onClick={() => setPending(null)}>{LAST_USED.cancel}</Button>
          <Button size="sm" aria-label={`${LAST_USED.reset}: ${AGENT_CHOICE_LABEL[pending]}`} onClick={() => { resetCliMemory(agentOf(pending)); setPending(null); }}>{LAST_USED.resetOne(AGENT_CHOICE_LABEL[pending])}</Button>
        </div>
      )}
    </Row>
  );
}

/** ticket 498: shortcuts the user asked not to be reminded about, each with a way back. */
export function MutedHints() {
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
