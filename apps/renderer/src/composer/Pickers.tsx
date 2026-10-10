import { PERMISSION_MODES, permissionModeInfo } from '#config';
import { ChevronDown, Cpu, ShieldCheck, ShieldOff, UserRound } from 'lucide-react';
import { useState } from 'react';
import type { PermissionMode } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { cn } from '../lib/cn';
import { bypassConfirmed, confirmBypass } from '../store/modes';
import { selectActiveSessionId } from '../store/selectors';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { BypassConfirm } from './BypassConfirm';

const chip = 'h-control-sm gap-1 px-2 text-muted-foreground';

export function ModelPicker() {
  const client = useClient();
  const actions = useActions();
  const profileId = useIdx((s) => s.draft.profileId);
  const current = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.model : null) ?? s.draft.model ?? 'default'; });
  const sessionId = useIdx(selectActiveSessionId);
  // The host asks the live session's driver (`supportedModels()`); before a session runs the list is empty.
  const models = useAsync(
    () => (sessionId ? client.call('session.models', { sessionId, ...(profileId ? { profileId } : {}) }) : Promise.resolve([])),
    [profileId, sessionId],
  );
  const entries: MenuEntry[] = (models.data ?? []).map((m) => ({
    kind: 'item', id: m.value, label: m.displayName, checked: m.value === current,
    ...(m.description ? { description: m.description } : {}),
    onSelect: () => void actions.setModel(m.value),
  }));
  return (
    <DropdownMenu label="Model" side="top" entries={entries.length ? entries : [{ kind: 'label', id: 'none', label: models.status === 'error' ? "Models didn't load" : models.status === 'ready' ? 'Models appear once the session starts' : 'Loading models…' }]}
      trigger={(p) => <Button {...p} aria-label={`Model: ${current}`} variant="ghost" className={chip}><Cpu />{current}<ChevronDown /></Button>} />
  );
}

/** Order, labels and one-line descriptions come from config (sourced from the SDK's PermissionMode docs). */
export function ModePicker() {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  const mode = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.permissionMode : null) ?? s.draft.mode; });
  const [confirming, setConfirming] = useState(false);
  const info = permissionModeInfo(mode);
  // Bypass has no keyboard shortcut and asks once per project before it applies.
  const choose = (next: PermissionMode) => {
    if (next === 'bypass' && next !== mode && !bypassConfirmed(projectId)) { setConfirming(true); return; }
    void actions.setMode(next);
  };
  return (
    <>
      <DropdownMenu label="Permission mode" side="top"
        entries={PERMISSION_MODES.map((m) => ({
          kind: 'item', id: m.id, label: m.label, description: m.description, checked: m.id === mode, destructive: m.dangerous, onSelect: () => choose(m.id),
        }))}
        trigger={(p) => (
          <Button {...p} aria-label={`Mode: ${info.label}`} variant="ghost" className={cn(chip, info.dangerous && 'text-error-foreground [&_svg]:text-error-foreground')}>
            {info.dangerous ? <ShieldOff /> : <ShieldCheck />}{info.label}<ChevronDown />
          </Button>
        )} />
      <BypassConfirm open={confirming} scope="in this project" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); if (projectId) confirmBypass(projectId); void actions.setMode('bypass'); }} />
    </>
  );
}

export function ProfilePicker() {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const locked = useIdx((s) => selectActiveSessionId(s) !== null);
  const profileId = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId; });
  const label = profiles.find((p) => p.id === profileId)?.label ?? 'No profile';
  return (
    <DropdownMenu label="Profile" side="top"
      entries={profiles.map((p) => ({ kind: 'item', id: p.id, label: p.label, description: p.provider, checked: p.id === profileId, onSelect: () => actions.setDraftProfile(p.id) }))}
      trigger={(p) => (
        <Button {...p} disabled={locked} title={locked ? 'Profile is fixed for this session' : undefined}
          aria-label={`Profile: ${label}`} variant="ghost" className={chip}><UserRound />{label}<ChevronDown /></Button>
      )} />
  );
}
