import { ChevronDown, Cpu, ShieldCheck, UserRound } from 'lucide-react';
import type { PermissionMode } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, DropdownMenu, type MenuEntry } from '../ui';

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

const MODES: { value: PermissionMode; label: string; description: string }[] = [
  { value: 'ask', label: 'Ask first', description: 'Approve each tool call' },
  { value: 'plan', label: 'Plan only', description: 'Read and plan, no edits' },
  { value: 'auto', label: 'Auto-approve', description: 'Run tools without asking' },
];

export function ModePicker() {
  const actions = useActions();
  const mode = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.permissionMode : null) ?? s.draft.mode; });
  const label = MODES.find((m) => m.value === mode)?.label ?? mode;
  return (
    <DropdownMenu label="Permission mode" side="top"
      entries={MODES.map((m) => ({ kind: 'item', id: m.value, label: m.label, description: m.description, checked: m.value === mode, onSelect: () => void actions.setMode(m.value) }))}
      trigger={(p) => <Button {...p} aria-label={`Mode: ${label}`} variant="ghost" className={chip}><ShieldCheck />{label}<ChevronDown /></Button>} />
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
