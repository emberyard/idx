import { MODELS, PERMISSION_MODES, permissionModeInfo } from '#config';
import { ChevronDown, Cpu, ShieldCheck, ShieldOff, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ModelInfo, PermissionMode } from '../host/rpc';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { bypassConfirmed, confirmBypass } from '../store/modes';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { selectActiveSessionId } from '../store/selectors';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { BypassConfirm } from './BypassConfirm';
import { groupModels, modelLabel } from './models';

const chip = 'h-control-sm gap-1 px-2 text-muted-foreground';
/**
 * The chips shrink in a fixed order when the toolbar runs out of room: profile first, then model, then
 * (after the queue hint has gone, see toolbarFit.ts) mode last. Steep shrink ratios make that sequential;
 * `!` beats the Button base `shrink-0` (cn does not merge). Labels keep `picker-label-min` (via --picker-min), so an ellipsis stays
 * (full name in the chip's title); on a compact slab (`LAYOUT.composerCompactMaxWidth`) model and profile show only their icon.
 */
const SHRINK = { profile: 'shrink-1000000!', model: 'shrink-1000!', mode: 'shrink!' } as const;
type PickerRole = keyof typeof SHRINK;
// `--picker-min` (icon + chevron + min(label, picker-label-min)) is measured and set by toolbarFit.ts.
const chipFor = (role: PickerRole) => `${chip} ${SHRINK[role]} min-w-(--picker-min)`;
const ChipLabel = ({ children }: { children: string }) => <span data-picker-label className="truncate">{children}</span>;

const modelItem = (m: ModelInfo, current: string, onSelect: (v: string) => void): MenuEntry => ({
  kind: 'item', id: m.value, label: m.displayName, checked: m.value === current,
  ...(m.description ? { description: m.description } : {}),
  onSelect: () => onSelect(m.value),
});

/**
 * Model picker: Default (Recommended), then the newest model of each family, then
 * "More models ›" with everything else. All from the host's list (live session, else its cache);
 * nothing about models is written in the renderer.
 */
export function ModelPicker({ compact = false }: { compact?: boolean } = {}) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const sessionId = useIdx(selectActiveSessionId);
  const current = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.model : null) ?? s.draft.model ?? MODELS.defaultAlias; });
  const models = useIdx((s) => s.models);
  const [view, setView] = useState<'main' | 'more'>('main');
  const draftProfileId = useIdx((s) => s.draft.profileId);
  // Gemini parity: the list belongs to the chat's CLI. A Gemini chat/draft must not keep showing Claude's models.
  const gemini = useIdx((s) => { const id = selectActiveSessionId(s); return id ? s.sessions[id]?.kind === 'gemini' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'gemini'; });
  const load = useAsync(async () => {
    const list = await client.call('session.models', sessionId ? { sessionId } : gemini && draftProfileId ? { profileId: draftProfileId } : {});
    if (list.length > 0 || gemini) store.setState({ models: list });
    return list;
  }, [sessionId, draftProfileId, gemini]);
  const groups = useMemo(() => groupModels(models), [models]);
  const pick = (value: string) => { setView('main'); void actions.setModel(value); };
  const label = modelLabel(current, models);
  const isDefault = current === MODELS.defaultAlias || current === groups.default?.value;
  const defaultName = groups.default ? modelLabel(MODELS.defaultAlias, models) : null;

  const main: MenuEntry[] = [
    {
      kind: 'item', id: MODELS.defaultAlias, label: 'Default', checked: isDefault,
      description: defaultName ? `Recommended · ${defaultName}` : 'Recommended',
      onSelect: () => pick(groups.default?.value ?? MODELS.defaultAlias),
    },
  ];
  if (groups.latest.length > 0) main.push({ kind: 'separator', id: 'sep-latest' }, ...groups.latest.map((m) => modelItem(m, current, pick)));
  if (Object.keys(groups.more).length > 0) {
    main.push({ kind: 'separator', id: 'sep-more' }, { kind: 'item', id: 'more', label: 'More models ›', keepOpen: true, onSelect: () => setView('more') });
  }
  if (models.length === 0) {
    main.push({ kind: 'label', id: 'none', label: load.status === 'error' ? "Models didn't load" : load.status === 'ready' ? 'Other models appear once a chat starts' : 'Loading models…' });
  }
  const more: MenuEntry[] = [
    { kind: 'item', id: 'back', label: '‹ Back', keepOpen: true, onSelect: () => setView('main') },
    ...Object.entries(groups.more).flatMap(([family, list]): MenuEntry[] => [
      { kind: 'label', id: `fam-${family}`, label: family },
      ...list.map((m) => modelItem(m, current, pick)),
    ]),
  ];
  return (
    <DropdownMenu label="Model" side="top" entries={view === 'more' ? more : main}
      onOpenChange={(o) => { if (!o) setView('main'); }}
      trigger={(p) => {
        const name = label === MODELS.unknownLabel ? label : `Model: ${label}`;
        return (
          <Button {...p} aria-label={name} title={name} variant="ghost" data-picker="model" className={chipFor('model')}>
            <Cpu />{compact ? null : <ChipLabel>{label}</ChipLabel>}<ChevronDown />
          </Button>
        );
      }} />
  );
}

export const FROM_CLAUDE_SETTINGS = 'from Claude Code settings';

/** Order, labels and one-line descriptions come from config (sourced from the SDK's PermissionMode docs). */
export function ModePicker() {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  const mode = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.permissionMode : null) ?? s.draft.mode; });
  const hasChat = useIdx((s) => selectActiveSessionId(s) !== null);
  // ticket 63: a chat not started yet begins in Claude Code's own default mode (like the terminal); say where it came from.
  const claudeMode = useClaudeDefaults((d) => d.defaults?.permissionMode ?? null);
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  const fromSettings = !hasChat && !alwaysBypass ? claudeMode : null;
  const [confirming, setConfirming] = useState(false);
  const info = permissionModeInfo(mode);
  const title = `Mode: ${info.label}${fromSettings === mode ? ` (${FROM_CLAUDE_SETTINGS})` : ''}`;
  // Bypass has no keyboard shortcut and asks once per project before it applies.
  const choose = (next: PermissionMode) => {
    if (next === 'bypass' && next !== mode && !bypassConfirmed(projectId)) { setConfirming(true); return; }
    void actions.setMode(next);
  };
  return (
    <>
      <DropdownMenu label="Permission mode" side="top"
        entries={PERMISSION_MODES.map((m) => ({
          kind: 'item', id: m.id, label: m.label, description: m.id === fromSettings ? `${m.description} · ${FROM_CLAUDE_SETTINGS}` : m.description,
          checked: m.id === mode, destructive: m.dangerous, onSelect: () => choose(m.id),
        }))}
        trigger={(p) => (
          <Button {...p} aria-label={`Mode: ${info.label}`} title={title} variant="ghost" data-picker="mode" className={cn(chipFor('mode'), info.dangerous && 'text-error-foreground [&_svg]:text-error-foreground')}>
            {info.dangerous ? <ShieldOff /> : <ShieldCheck />}<ChipLabel>{info.label}</ChipLabel><ChevronDown />
          </Button>
        )} />
      <BypassConfirm open={confirming} scope="in this project" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); if (projectId) confirmBypass(projectId); void actions.setMode('bypass'); }} />
    </>
  );
}

export function ProfilePicker({ compact = false }: { compact?: boolean } = {}) {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const locked = useIdx((s) => selectActiveSessionId(s) !== null);
  const profileId = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId; });
  const label = profiles.find((p) => p.id === profileId)?.label ?? 'No profile';
  return (
    <DropdownMenu label="Profile" side="top"
      entries={profiles.map((p) => ({ kind: 'item', id: p.id, label: p.label, description: p.provider, checked: p.id === profileId, onSelect: () => actions.setDraftProfile(p.id) }))}
      trigger={(p) => (
        <Button {...p} disabled={locked} title={locked ? `Profile: ${label} (fixed for this chat)` : `Profile: ${label}`}
          aria-label={`Profile: ${label}`} variant="ghost" data-picker="profile" data-collapsed={locked || undefined} className={chipFor('profile')}>
          {/* Fixed once the session exists: just the icon (the name stays in aria-label and the tooltip title). */}
          <UserRound />{compact || locked ? null : <ChipLabel>{label}</ChipLabel>}{locked ? null : <ChevronDown />}
        </Button>
      )} />
  );
}
