import { LAYERED_DEFAULTS } from '@idx/protocol/config-layered-defaults';
import { diffLines } from '@idx/protocol/layered-defaults';
import type { LayeredDefaultsState, LayeredItemView } from '@idx/protocol/schemas';
import { EllipsisVertical } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { AsyncBoundary, Badge, Button, DropdownMenu, IconButton, SkeletonList, toast } from '../ui';
import { Section, SettingRow } from './row';

/**
 * ticket 509 and 1165: Settings ▸ Rules & memory ▸ Advanced ▸ Templates and instructions. The templates and instructions the app ships, each with its source
 * layer, ⋯ Edit and Show changes, and a reset slot while it differs from the built-in text. The working-rule texts are edited on their own rows
 * (the 10 `rule:<id>` items are not listed here). Shown only while the Labs switch is on; the scope is the Working rules section's own.
 */
export function LayeredDefaults({ projectId }: { projectId?: string | undefined }) {
  const lab = useLab(LAYERED_DEFAULTS.labId);
  return lab.state === 'off' ? null : <Body projectId={projectId} labState={lab.state} />;
}

function Body({ projectId, labState }: { projectId?: string | undefined; labState: string }) {
  const C = LAYERED_DEFAULTS.copy;
  const client = useClient();
  const state = useAsync<LayeredDefaultsState>(() => client.call('defaults.get', projectId ? { projectId } : {}), [projectId, labState]);
  const save = async (id: string, text: string | null) => {
    try { await client.call('defaults.set', { ...(projectId ? { projectId } : {}), id, text }); } catch (e) { toast({ title: C.notSaved, description: errorMessage(e), tone: 'error' }); }
    state.retry();
  };
  const items = (state.data?.items ?? []).filter((i) => i.kind !== 'rules');
  return (
    <div data-setting-key="layeredDefaults" data-layered-defaults className="flex flex-col gap-8">
      <AsyncBoundary status={state.status} error={state.error} isEmpty={false} onRetry={state.retry} errorTitle={C.loadFailed} empty={null} skeleton={<SkeletonList rows={4} label={C.loading} />}>
        {LAYERED_DEFAULTS.kinds.filter((k) => k.id !== 'rules').map((k, n) => (
          <Section key={k.id} name={n === 0 ? 'Templates and instructions' : k.title} title={k.title}
            more={<>{k.help}{n === 0 ? ` ${C.intro}` : ''}{n === 0 && projectId ? ` ${C.projectNote}` : ''}{n === 0 && state.data && !state.data.on ? ` ${C.labOffNote}` : ''}</>}>
            {items.filter((i) => i.kind === k.id).map((i) => <ItemRow key={i.id} item={i} onSave={(t) => save(i.id, t)} />)}
          </Section>
        ))}
      </AsyncBoundary>
    </div>
  );
}

function ItemRow({ item, onSave }: { item: LayeredItemView; onSave: (text: string | null) => Promise<void> }) {
  const C = LAYERED_DEFAULTS.copy;
  const [editing, setEditing] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [draft, setDraft] = useState(item.ownText ?? item.inheritedText);
  useEffect(() => { if (!editing) setDraft(item.ownText ?? item.inheritedText); }, [item.ownText, item.inheritedText, editing]);
  const diff = item.edited ? diffLines(item.defaultText, item.text) : [];
  const below = editing || showDiff ? (
    <div className="flex flex-col gap-2">
      {editing ? (
        <div className="flex flex-col gap-2">
          <textarea aria-label={`${C.edit}: ${item.title}`} rows={5} maxLength={LAYERED_DEFAULTS.textMaxChars} value={draft} onChange={(e) => setDraft(e.target.value)}
            className="w-full resize-y rounded-lg border border-field-border bg-background px-2.5 py-2 type-code text-foreground shadow-none focus-ring" />
          <div className="flex gap-2">
            <Button size="xs" onClick={() => { void onSave(draft).then(() => setEditing(false)); }}>{C.save}</Button>
            <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>{C.cancel}</Button>
          </div>
        </div>
      ) : null}
      {showDiff ? (
        item.edited ? (
          <pre data-diff className="max-h-60 overflow-auto rounded-lg border border-border bg-background p-2 type-code break-words whitespace-pre-wrap">
            {diff.map((l, n) => (
              <span key={n} data-op={l.op} className={l.op === 'add' ? 'block text-success-foreground' : l.op === 'remove' ? 'block text-diff-del' : 'block text-muted-foreground'}>
                {l.op === 'add' ? '+ ' : l.op === 'remove' ? '− ' : '  '}{l.text}
              </span>
            ))}
          </pre>
        ) : <p className="type-meta text-muted-foreground">{C.sameAsDefault}</p>
      ) : null}
    </div>
  ) : undefined;
  return (
    <div data-layered-id={item.id} data-source={item.source} className="border-b border-border/70 last:border-b-0">
      <SettingRow label={item.title} legacyHelp={item.summary} changed={item.ownText !== undefined} defaultLabel={C.layerLabel['built-in']} onReset={() => void onSave(null)} below={below}>
        <Badge tone={item.source === 'built-in' ? 'neutral' : 'primary'}>{C.layerLabel[item.source]}</Badge>
        <DropdownMenu label={`${item.title} menu`} align="end"
          entries={[
            { kind: 'item', id: 'edit', label: `${C.edit}…`, onSelect: () => setEditing(!editing) },
            { kind: 'item', id: 'diff', label: C.diff, checked: showDiff, onSelect: () => setShowDiff(!showDiff) },
          ]}
          trigger={(p) => <IconButton {...p} label={`${item.title}: more`} size="xs" variant="ghost-muted"><EllipsisVertical aria-hidden /></IconButton>} />
      </SettingRow>
    </div>
  );
}
