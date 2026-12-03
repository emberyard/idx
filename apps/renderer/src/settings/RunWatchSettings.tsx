import { RUN_WATCH, resolveRunLimit, runRuleOn, type RunRuleId } from '@idx/protocol/config-run-watch';
import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useClient } from '../store/context';
import { Input, Switch, toast } from '../ui';
import { Card } from './parts';
import { SettingRow } from './row';

const C = RUN_WATCH.copy;
const whole = (id: RunRuleId, v: string): boolean => /^\d+$/.test(v.trim()) && resolveRunLimit(id, Number(v)) === Number(v);

/**
 * ticket 1604: Settings ▸ Diagnostics ▸ Running now: the five rules' switches and thresholds with Reset, and the opt-in "pause and ask at the token cap"
 * (default Off). The host does the looking; changes apply on its next check.
 */
export function RunWatchSettings() {
  const client = useClient();
  const [off, setOff] = useState<readonly string[]>([]);
  const [limits, setLimits] = useState<Readonly<Record<string, number>>>({});
  const [pause, setPause] = useState(false);
  const live = useRef(true);
  const edited = useRef(false);
  useEffect(() => {
    live.current = true; edited.current = false;
    void Promise.resolve().then(() => client.call('settings.get', {})).then((s) => {
      if (!live.current || edited.current) return;
      setOff(s?.runWatchOff ?? []); setLimits(s?.runWatchLimits ?? {}); setPause(s?.runWatchPause === true);
    }, () => undefined);
    return () => { live.current = false; };
  }, [client]);
  const save = (patch: { runWatchOff?: RunRuleId[]; runWatchLimits?: Record<string, number>; runWatchPause?: boolean }) => {
    edited.current = true;
    void client.call('settings.set', patch).catch(() => { toast({ title: "Setting wasn't saved", tone: 'error' }); });
  };
  const setRuleOn = (id: RunRuleId, want: boolean) => {
    const next = (want ? off.filter((x) => x !== id) : [...off, id]) as RunRuleId[];
    setOff(next); save({ runWatchOff: next });
  };
  const setLimit = (id: RunRuleId, v: number | undefined) => {
    const next = { ...limits };
    if (v === undefined || v === RUN_WATCH.rules[id].defaultValue) delete next[id]; else next[id] = v;
    setLimits(next); save({ runWatchLimits: next });
  };
  return (
    <div className="flex flex-col gap-3" data-run-watch-settings>
      <Card>
        <SettingRow k="runWatchOff" more={C.settingsNote} changed={off.length > 0} defaultLabel="All on" onReset={() => { setOff([]); save({ runWatchOff: [] }); }}
          below={(
            <ul>
              {RUN_WATCH.ids.map((id) => {
                const r = RUN_WATCH.rules[id];
                return (
                  <li key={id} data-setting-item={id} data-run-watch-setting={id} className="flex items-center gap-3 border-b border-border/70 py-2 last:border-b-0">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="type-ui">{`${r.word}: ${r.label}`}</span>
                      <span className="type-meta text-muted-foreground">{r.help}</span>
                    </span>
                    <Switch aria-label={`${r.word}: ${r.label}`} checked={runRuleOn(id, off)} onChange={(e) => setRuleOn(id, e.target.checked)} />
                  </li>
                );
              })}
            </ul>
          )} />
        <SettingRow k="runWatchLimits" changed={Object.keys(limits).length > 0} defaultLabel="6 h / 30 min / 5M" onReset={() => { setLimits({}); save({ runWatchLimits: {} }); }}
          below={(
            <ul>
              {RUN_WATCH.ids.filter((id) => RUN_WATCH.rules[id].limits.max > 0).map((id) => (
                <li key={id} data-setting-item={`${id}-limit`} className="border-b border-border/70 py-2 last:border-b-0">
                  <LimitInput id={id} value={limits[id] === undefined ? null : String(limits[id])} disabled={!runRuleOn(id, off)} onCommit={(v) => setLimit(id, v === '' ? undefined : Number(v))} />
                </li>
              ))}
            </ul>
          )} />
        <SettingRow k="runWatchPause" changed={pause} defaultLabel="Off" more={C.pauseHelp} onReset={() => { setPause(false); save({ runWatchPause: false }); }}>
          <Switch aria-label={C.pauseTitle} checked={pause} disabled={!runRuleOn('token', off)} onChange={(e) => { setPause(e.target.checked); save({ runWatchPause: e.target.checked }); }} />
        </SettingRow>
      </Card>
    </div>
  );
}

function LimitInput({ id, value, disabled, onCommit }: { id: RunRuleId; value: string | null; disabled: boolean; onCommit(v: string): void }) {
  const r = RUN_WATCH.rules[id];
  const [draft, setDraft] = useState(value ?? '');
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value ?? ''); }, [value]);
  const bad = draft.trim() !== '' && !whole(id, draft);
  const commit = () => { if (!bad) onCommit(draft.trim()); };
  const label = `${r.word}: ${r.unit}`;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 type-ui">{label}</span>
        <Input size="sm" inputMode="numeric" aria-label={label} aria-invalid={bad} value={draft} placeholder={String(r.defaultValue)} disabled={disabled} className="w-24 text-right tabular-nums"
          onChange={(e) => setDraft(e.target.value)} onFocus={() => { focused.current = true; }} onBlur={() => { focused.current = false; commit(); }} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      </div>
      {bad ? <p role="alert" className="type-meta text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.invalid(r.limits.min, r.limits.max)}</p> : null}
    </div>
  );
}
