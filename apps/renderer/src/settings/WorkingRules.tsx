import { WORKING_RULES } from '#config';
import type { HostSettings, WorkingRuleView, WorkingRulesState } from '@idx/protocol/schemas';
import { ChevronDown, Ellipsis } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, Button, Dialog, DialogFooter, DropdownMenu, IconButton, SkeletonList, Switch, Textarea, toast } from '../ui';
import { KeySwitchRow } from './KeySwitchRow';
import { OpenListRow, Section, SettingRow } from './row';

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

/**
 * Settings ▸ Rules & memory ▸ Working rules (ticket 547, rows: 1165): the standing instructions sent to every chat. One switch for the pack, "Applies to"
 * (every project or one), then one row per rule (switch, ⋯ Edit text…, a dot and a reset slot while it differs). The heading ⋯ holds "Reset all rules".
 * `scope` may be handed in (the page shares it with Templates and instructions); alone, the component keeps its own.
 */
export function WorkingRules({ scope: scopeProp, onScope }: { scope?: string; onScope?: (s: string) => void } = {}) {
  const C = WORKING_RULES;
  const client = useClient();
  const all = useIdx((s) => s.projects);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [all]);
  const [ownScope, setOwnScope] = useState(USER);
  const scope = scopeProp ?? ownScope;
  const setScope = (v: string) => { setOwnScope(v); onScope?.(v); };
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
  const anyChanged = rules.some((r) => r.edited || r.on !== r.defaultOn);
  const picker = (
    <DropdownMenu label={C.scopeLabel} align="end"
      entries={[{ kind: 'item', id: USER, label: C.scopeUser, checked: scope === USER, onSelect: () => setScope(USER) },
        ...projects.map((p) => ({ kind: 'item' as const, id: p.id, label: p.name, checked: scope === p.id, onSelect: () => setScope(p.id) }))]}
      trigger={(p) => <Button {...p} variant="secondary" size="sm" aria-label={`${C.scopeLabel}: ${scopeName}`}><span className="max-w-48 truncate">{scopeName}</span><ChevronDown /></Button>} />
  );
  return (
    <>
      <Section name={C.section} title={C.section}
        more={<span className="flex flex-col gap-2"><span className="block">{C.intro}</span>{scope === USER ? null : <span className="block">{C.projectHelp}</span>}<span className="flex items-center gap-2"><span>{C.scopeLabel}</span>{picker}</span></span>}
        menu={[{ kind: 'item', id: 'reset-all-rules', label: 'Reset all rules', disabled: !anyChanged, onSelect: () => setConfirmAll(true) }]}>
        <KeySwitchRow k="workingRulesEnabled" checked={d?.enabled ?? true} disabled={!d} onChange={(v) => void save((r) => r, { workingRulesEnabled: v })} before={<span aria-hidden className="size-control-xs shrink-0" />} />
        <OpenListRow name="working-rules" label={C.eachRule} {...(d ? { help: C.rulesOn(rules.filter((r) => r.on).length, rules.length) } : {})} keys={['workingRules']}>
        <div data-setting-key="workingRules">
          <AsyncBoundary status={state.status} error={state.error} isEmpty={false} onRetry={state.retry} errorTitle="Working rules didn't load" empty={null}
            skeleton={<SkeletonList rows={4} label="Loading working rules" />}>
            {rules.map((r) => <RuleRow key={r.id} rule={r} disabled={!d?.enabled}
              onToggle={(on) => void setRule(r.id, (o) => ({ ...o, on }))}
              onText={(text) => void setRule(r.id, (o) => {
                const { text: _drop, ...rest } = o;
                return text === '' || text === r.defaultText ? rest : { ...rest, text };
              })}
              onReset={() => void save((rec) => { delete rec[r.id]; return rec; })} />)}
          </AsyncBoundary>
        </div>
        </OpenListRow>
      </Section>
      <Dialog open={confirmAll} onOpenChange={setConfirmAll} title={C.resetAll} description={C.resetAllConfirm}>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setConfirmAll(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => { setConfirmAll(false); void save(() => ({})); }}>{C.resetAll}</Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

function RuleRow({ rule, disabled, onToggle, onText, onReset }: { rule: WorkingRuleView; disabled: boolean; onToggle: (on: boolean) => void; onText: (text: string) => void; onReset: () => void }) {
  const C = WORKING_RULES;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(rule.text);
  useEffect(() => setDraft(rule.text), [rule.text]);
  const pristine = !rule.edited && rule.on === rule.defaultOn;
  return (
    <div data-rule-id={rule.id} data-setting-item={rule.id} className="border-b border-border/70 last:border-b-0">
      <SettingRow label={rule.title} legacyHelp={rule.summary} changed={!pristine} defaultLabel={rule.edited ? C.sourceLabel['built-in'] : rule.defaultOn ? 'On' : 'Off'} onReset={onReset}
        below={open ? (
          <Textarea variant="code" aria-label={`${C.editLabel}: ${rule.title}`} rows={6} maxLength={C.textMaxChars} value={draft} disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => { const t = draft.trim(); if (t !== rule.text.trim()) onText(t); }} />
        ) : undefined}>
        {rule.source === 'built-in' ? null : <span className="type-meta text-muted-foreground">{C.sourceLabel[rule.source]}</span>}
        {/* ticket 1183 r2: the menu sits before the switch, so every rule's switch is on the same right edge as the master switch. */}
        <DropdownMenu label={`${rule.title} menu`} align="end"
          entries={[{ kind: 'item', id: 'edit', label: `${C.editLabel}…`, onSelect: () => setOpen(!open) }]}
          trigger={(p) => <IconButton {...p} label={`${rule.title}: more`} size="xs" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
        <Switch aria-label={`${C.ruleOnLabel}: ${rule.title}`} checked={rule.on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
      </SettingRow>
    </div>
  );
}
