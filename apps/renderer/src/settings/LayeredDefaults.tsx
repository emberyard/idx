import { LAYERED_DEFAULTS } from '@idx/protocol/config-layered-defaults';
import { diffLines } from '@idx/protocol/layered-defaults';
import type { LayeredDefaultsState, LayeredItemView } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { AsyncBoundary, Badge, Button, SkeletonList, toast } from '../ui';
import { Card } from './parts';

/**
 * ticket 509: Settings ▸ Working rules ▸ Defaults and overrides. Every layered item with its source layer, Edit (for every project or one),
 * Reset to default and a diff against the built-in text. Shown only while the Labs switch is on; the scope is the Working rules page's own.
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
  const items = state.data?.items ?? [];
  return (
    <section data-layered-defaults className="flex flex-col gap-3">
      <h2 className="section-title">{C.section}</h2>
      <p className="text-sm text-muted-foreground">{C.intro}</p>
      {projectId ? <p className="text-xs text-muted-foreground">{C.projectNote}</p> : null}
      <AsyncBoundary status={state.status} error={state.error} isEmpty={false} onRetry={state.retry} errorTitle={C.loadFailed} empty={null} skeleton={<SkeletonList rows={4} label={C.loading} />}>
        {state.data && !state.data.on ? <p className="text-xs text-muted-foreground">{C.labOffNote}</p> : null}
        {LAYERED_DEFAULTS.kinds.map((k) => (
          <div key={k.id} className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{k.title}</h3>
            <p className="text-xs text-muted-foreground">{k.help}</p>
            {items.filter((i) => i.kind === k.id).map((i) => <ItemCard key={i.id} item={i} onSave={(t) => save(i.id, t)} />)}
          </div>
        ))}
      </AsyncBoundary>
    </section>
  );
}

function ItemCard({ item, onSave }: { item: LayeredItemView; onSave: (text: string | null) => Promise<void> }) {
  const C = LAYERED_DEFAULTS.copy;
  const [editing, setEditing] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [draft, setDraft] = useState(item.ownText ?? item.inheritedText);
  useEffect(() => { if (!editing) setDraft(item.ownText ?? item.inheritedText); }, [item.ownText, item.inheritedText, editing]);
  const diff = item.edited ? diffLines(item.defaultText, item.text) : [];
  return (
    <Card>
      <div data-layered-id={item.id} data-source={item.source} className="flex flex-col gap-2 p-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">{item.title}<Badge tone={item.source === 'built-in' ? 'neutral' : 'primary'}>{C.layerLabel[item.source]}</Badge></p>
          <p className="text-xs break-words text-muted-foreground">{item.summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="ghost-muted" aria-expanded={editing} aria-label={`${C.edit}: ${item.title}`} onClick={() => setEditing(!editing)}>{C.edit}</Button>
          <Button size="xs" variant="ghost-muted" aria-label={`${C.reset}: ${item.title}`} disabled={item.ownText === undefined} onClick={() => void onSave(null)}>{C.reset}</Button>
          <Button size="xs" variant="ghost-muted" aria-expanded={showDiff} aria-label={`${showDiff ? C.hideDiff : C.diff}: ${item.title}`} onClick={() => setShowDiff(!showDiff)}>{showDiff ? C.hideDiff : C.diff}</Button>
        </div>
        {editing ? (
          <div className="flex flex-col gap-2">
            <textarea aria-label={`${C.edit}: ${item.title}`} rows={5} maxLength={LAYERED_DEFAULTS.textMaxChars} value={draft} onChange={(e) => setDraft(e.target.value)}
              className="w-full resize-y rounded-lg border border-field-border bg-background px-2.5 py-2 font-mono text-xs text-foreground shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="flex gap-2">
              <Button size="xs" onClick={() => { void onSave(draft).then(() => setEditing(false)); }}>{C.save}</Button>
              <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>{C.cancel}</Button>
            </div>
          </div>
        ) : null}
        {showDiff ? (
          item.edited ? (
            <pre data-diff className="max-h-60 overflow-auto rounded-lg border border-border bg-background p-2 font-mono text-xs break-words whitespace-pre-wrap">
              {diff.map((l, n) => (
                <span key={n} data-op={l.op} className={l.op === 'add' ? 'block text-success-foreground' : l.op === 'remove' ? 'block text-diff-del' : 'block text-muted-foreground'}>
                  {l.op === 'add' ? '+ ' : l.op === 'remove' ? '− ' : '  '}{l.text}
                </span>
              ))}
            </pre>
          ) : <p className="text-xs text-muted-foreground">{C.sameAsDefault}</p>
        ) : null}
      </div>
    </Card>
  );
}
