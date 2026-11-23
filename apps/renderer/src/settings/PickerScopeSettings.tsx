import { AGENT_CHOICE_LABEL, MODEL_SWITCHER } from '#config';
import { useState } from 'react';
import { accountKey } from '../composer/switcher/pickerScope';
import { useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';
import { usePrefs } from '../theme/prefs';
import { Fold, Input, Switch } from '../ui';

const C = MODEL_SWITCHER.copy;

/**
 * Ticket 1370 (owner): cut the model picker's noise for good. Per agent and per account "Show in model picker" (the same setting as Hide in
 * the picker's filter row), and per account an optional "Only these models" list for a big catalogue. Kept on this Mac (prefs).
 */
export function PickerScopeSettings() {
  const profiles = useIdx((s) => s.profiles);
  const hidden = usePrefs((p) => p.pickerHidden);
  const only = usePrefs((p) => p.pickerOnlyModels);
  const set = (key: string, show: boolean) => {
    const cur = usePrefs.getState().pickerHidden.filter((k) => k !== key);
    usePrefs.getState().update({ pickerHidden: show ? cur : [...cur, key], pickerInclude: usePrefs.getState().pickerInclude.filter((k) => k !== key) });
  };
  const byAgent = new Map<string, { name: string; accounts: typeof profiles }>();
  for (const p of profiles) {
    const agent = kindInfo(p).agent;
    const key = agent === 'acp' ? `acp:${p.id}` : agent;
    const name = agent === 'acp' ? p.config?.acpName ?? p.label : AGENT_CHOICE_LABEL[agent];
    const g = byAgent.get(key) ?? { name, accounts: [] };
    g.accounts.push(p);
    byAgent.set(key, g);
  }
  const count = hidden.length + Object.keys(only).length;
  return (
    <Fold id="model-picker-scope" retain data-setting-key="pickerHidden" data-setting-label={C.settingsShow} label={count > 0 ? `${C.settingsTitle} (${count})` : C.settingsTitle}>
      <div data-picker-scope-settings className="flex flex-col gap-1 pt-2">
        <p className="px-1 text-xs text-muted-foreground">{C.settingsHelp}</p>
        <p data-setting-key="pickerOnlyModels" data-setting-label={C.settingsOnly} className="px-1 pb-1 text-xs text-muted-foreground">{C.settingsOnlyHelp}</p>
        {[...byAgent].map(([key, g]) => (
          <div key={key} className="flex flex-col rounded-lg border border-border/70">
            <ShowRow label={g.name} on={!hidden.includes(key)} onChange={(v) => set(key, v)} testId={key} />
            {!hidden.includes(key) ? g.accounts.map((a) => (
              <AccountRow key={a.id} label={a.label} on={!hidden.includes(accountKey(a.id))} onChange={(v) => set(accountKey(a.id), v)} id={a.id} only={only[a.id] ?? []} />
            )) : null}
          </div>
        ))}
      </div>
    </Fold>
  );
}

function ShowRow({ label, on, onChange, testId, inset = false }: { label: string; on: boolean; onChange(v: boolean): void; testId: string; inset?: boolean }) {
  return (
    <label className={`flex items-center gap-3 px-3 py-2 text-sm ${inset ? 'pl-6 text-muted-foreground' : 'font-medium'}`}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-xs text-muted-foreground">{C.settingsShow}</span>
      <Switch aria-label={`${C.settingsShow}: ${label}`} data-picker-show={testId} checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function AccountRow({ label, on, onChange, id, only }: { label: string; on: boolean; onChange(v: boolean): void; id: string; only: readonly string[] }) {
  const [text, setText] = useState(only.join(', '));
  const save = () => {
    const list = text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean).slice(0, MODEL_SWITCHER.scopeMaxKeys);
    const all = { ...usePrefs.getState().pickerOnlyModels };
    if (list.length > 0) all[id] = list; else delete all[id];
    usePrefs.getState().update({ pickerOnlyModels: all });
  };
  return (
    <div className="flex flex-col border-t border-border/50">
      <ShowRow label={label} on={on} onChange={onChange} testId={accountKey(id)} inset />
      {on ? (
        <div className="flex items-center gap-3 pb-2 pl-6 pr-3">
          <span className="shrink-0 text-xs text-muted-foreground">{C.settingsOnly}</span>
          <Input size="sm" aria-label={`${C.settingsOnly}: ${label}`} data-picker-only={id} placeholder={C.settingsOnlyHint} value={text}
            onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
        </div>
      ) : null}
    </div>
  );
}
