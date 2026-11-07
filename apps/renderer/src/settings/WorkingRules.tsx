import { WORKING_RULES } from '#config';
import type { HostSettings, WorkingRuleView, WorkingRulesState } from '@idx/protocol/schemas';
import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, Badge, Button, Dialog, DropdownMenu, SkeletonList, Switch, toast } from '../ui';
import { LayeredDefaults } from './LayeredDefaults';
import { Card, Row } from './parts';

type Override = { on?: boolean | undefined; text?: string | undefined };
type Record_ = Record<string, Override>;
const USER = 'user';

/** The record a change goes into: the user's layer, or one project's. Returns the settings patch for the whole top-level key. */
function patchFor(settings: HostSettings, scope: string, change: (rec: Record_) => Record_): Partial<HostSettings> {
  if (scope === USER) return { workingRules: change({ ...(settings.workingRules ?? {}) }) };
  const all = { ...(settings.workingRulesByProject ?? {}) };
  const next = change({ ...(all[scope] ?? {}) });
  if (Object.keys(next).length === 0) delete all[scope]; else all[scope] = next;
  return { workingRulesByProject: all };
}

/** Settings ▸ Working rules (ticket 547): the standing instructions sent to every chat, per rule on/off and text, for all projects or one. */
export function WorkingRules() {
  const C = WORKING_RULES;
  const client = useClient();
  const all = useIdx((s) => s.projects);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [all]);
  const [scope, setScope] = useState(USER);
  const [confirmAll, setConfirmAll] = useState(false);
  const state = useAsync<WorkingRulesState>(() => client.call('rules.get', scope === USER ? {} : { projectId: scope }), [scope]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const scopeName = scope === USER ? C.scopeUser : projects.find((p) => p.id === scope)?.name ?? C.scopeProject;

  /** Saves run one after another (a blur and a click can land together), each reading the settings fresh; then the resolved state is re-read. */
  const save = (patchOf: (rec: Record_) => Record_, top?: Partial<HostSettings>) => {
    queue.current = queue.current.then(async () => {
      try {
        const cur = await client.call('settings.get', {});
        await client.call('settings.set', top ?? patchFor(cur, scope, patchOf));
      } catch (e) {
        toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
      }
      state.retry();
    });
    return queue.current;
  };
  const setRule = (id: string, change: (o: Override) => Override) => save((rec) => {
    const next = change({ ...(rec[id] ?? {}) });
    if (next.on === undefined && next.text === undefined) delete rec[id]; else rec[id] = next;
    return rec;
  });

  const d = state.data;
  const rules = d?.rules ?? [];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{C.intro}</p>
      <Card>
        <Row label={C.masterLabel} description={C.masterHelp}>
          <Switch aria-label={C.masterLabel} checked={d?.enabled ?? true} disabled={!d}
            onChange={(e) => void save((r) => r, { workingRulesEnabled: e.target.checked })} />
        </Row>
        <Row label={C.scopeLabel} description={scope === USER ? undefined : C.projectHelp}>
          <DropdownMenu label={C.scopeLabel} align="end"
            entries={[{ kind: 'item', id: USER, label: C.scopeUser, checked: scope === USER, onSelect: () => setScope(USER) },
              ...projects.map((p) => ({ kind: 'item' as const, id: p.id, label: p.name, checked: scope === p.id, onSelect: () => setScope(p.id) }))]}
            trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${C.scopeLabel}: ${scopeName}`}><span className="max-w-48 truncate">{scopeName}</span><ChevronDown /></Button>} />
        </Row>
      </Card>
      <AsyncBoundary status={state.status} error={state.error} isEmpty={false} onRetry={state.retry} errorTitle="Working rules didn't load" empty={null}
        skeleton={<SkeletonList rows={4} label="Loading working rules" />}>
        <div className="flex flex-col gap-3">
          {rules.map((r) => <RuleCard key={r.id} rule={r} disabled={!d?.enabled}
            onToggle={(on) => void setRule(r.id, (o) => ({ ...o, on }))}
            onText={(text) => void setRule(r.id, (o) => {
              const { text: _drop, ...rest } = o;
              return text === '' || text === r.defaultText ? rest : { ...rest, text };
            })}
            onReset={() => void save((rec) => { delete rec[r.id]; return rec; })} />)}
        </div>
        {rules.some((r) => r.edited || r.on !== r.defaultOn) ? <div><Button variant="outline" size="sm" onClick={() => setConfirmAll(true)}>{C.resetAll}</Button></div> : null}
      </AsyncBoundary>
      <LayeredDefaults projectId={scope === USER ? undefined : scope} />
      <Dialog open={confirmAll} onOpenChange={setConfirmAll} title={C.resetAll} description={C.resetAllConfirm}>
        <div className="flex justify-end gap-2 p-4">
          <Button variant="ghost" onClick={() => setConfirmAll(false)}>Cancel</Button>
          <Button onClick={() => { setConfirmAll(false); void save(() => ({})); }}>{C.resetAll}</Button>
        </div>
      </Dialog>
    </div>
  );
}

function RuleCard({ rule, disabled, onToggle, onText, onReset }: { rule: WorkingRuleView; disabled: boolean; onToggle: (on: boolean) => void; onText: (text: string) => void; onReset: () => void }) {
  const C = WORKING_RULES;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(rule.text);
  useEffect(() => setDraft(rule.text), [rule.text]);
  const pristine = !rule.edited && rule.on === rule.defaultOn;
  return (
    <Card>
      <div data-rule-id={rule.id} className="flex flex-col gap-2 p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm font-medium">{rule.title}<Badge tone={rule.source === 'built-in' ? 'neutral' : 'primary'}>{C.sourceLabel[rule.source]}</Badge></p>
            <p className="text-xs break-words text-muted-foreground">{rule.summary}</p>
          </div>
          <Switch aria-label={`${C.ruleOnLabel}: ${rule.title}`} checked={rule.on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
        </div>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost-muted" aria-expanded={open} aria-label={`${C.editLabel}: ${rule.title}`} onClick={() => setOpen(!open)}>{C.editLabel}<ChevronDown /></Button>
          {pristine ? null : <Button size="xs" variant="ghost-muted" aria-label={`${C.resetRule}: ${rule.title}`} onClick={onReset}>{C.resetRule}</Button>}
        </div>
        {open ? (
          <textarea aria-label={`${C.editLabel}: ${rule.title}`} rows={6} maxLength={C.textMaxChars} value={draft} disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => { const t = draft.trim(); if (t !== rule.text.trim()) onText(t); }}
            className="w-full resize-y rounded-lg border border-field-border bg-background px-2.5 py-2 font-mono text-xs text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground disabled:opacity-100" />
        ) : null}
      </div>
    </Card>
  );
}
