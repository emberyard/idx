import { SUPERVISOR, resolveSupervisorLimit, supervisorRuleOn, type SupervisorRuleId } from '@idx/protocol/config-supervisor';
import { TriangleAlert } from 'lucide-react';
import type { SupervisorChat } from '@idx/protocol/supervisor';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDuration, formatUsd } from '../lib/format';
import { useActions, useClient, useIdx } from '../store/context';
import { Input, Switch, TextLink, toast } from '../ui';
import { Card, Row } from './parts';
import { SettingRow } from './row';
import type { SupervisorList } from '../host/rpc';

const whole = (id: SupervisorRuleId, v: string): boolean => /^\d+$/.test(v.trim()) && resolveSupervisorLimit(id, Number(v)) === Number(v);

/**
 * ticket 506, Settings ▸ Diagnostics ▸ Supervisor: the chats the Supervisor flagged right now, each with why (the sentence and the numbers
 * behind it), and the rules' switches and thresholds with their defaults and Reset. The host does the looking; this only reads
 * `supervisor.list` while it is open. A flag never stops or changes a chat.
 */
export function SupervisorCard() {
  const C = SUPERVISOR.copy;
  const client = useClient();
  const [list, setList] = useState<SupervisorList | null>(null);
  const [off, setOff] = useState<readonly string[]>([]);
  const [limits, setLimits] = useState<Readonly<Record<string, number>>>({});
  const live = useRef(true);
  /** Once the person has changed a rule or a limit, a late settings.get must not put the old switches back. */
  const edited = useRef(false);
  const read = useCallback(() => { void Promise.resolve().then(() => client.call('supervisor.list', {})).then((l) => { if (live.current && l && Array.isArray(l.chats)) setList(l); }, () => undefined); }, [client]);
  useEffect(() => {
    live.current = true;
    edited.current = false;
    read();
    void Promise.resolve().then(() => client.call('settings.get', {})).then((s) => {
      if (!live.current || edited.current) return;
      setOff(s?.supervisorOff ?? []);
      setLimits(s?.supervisorLimits ?? {});
    }, () => undefined);
    const t = window.setInterval(read, SUPERVISOR.uiRefreshMs);
    return () => { live.current = false; window.clearInterval(t); };
  }, [client, read]);
  const save = (patch: { supervisorOff?: SupervisorRuleId[]; supervisorLimits?: Record<string, number> }) => {
    void client.call('settings.set', patch).then(() => { read(); }, () => { toast({ title: "Setting wasn't saved", tone: 'error' }); });
  };
  const setRuleOn = (id: SupervisorRuleId, want: boolean) => {
    edited.current = true;
    const next = (want ? off.filter((x) => x !== id) : [...off, id]) as SupervisorRuleId[];
    setOff(next);
    save({ supervisorOff: next });
  };
  const setLimit = (id: SupervisorRuleId, v: number | undefined) => {
    edited.current = true;
    const next = { ...limits };
    if (v === undefined || v === SUPERVISOR.rules[id].defaultValue) delete next[id]; else next[id] = v;
    setLimits(next);
    save({ supervisorLimits: next });
  };
  // The host decides (it checks the Labs switch); until it answers nothing is claimed.
  const enabled = list !== null && list.enabled;
  return (
    <div className="flex flex-col gap-3" data-supervisor-card>
      <Card>
        <Row label={C.section} description={C.hint}><span /></Row>
        {list !== null && !enabled ? <p className="px-3 py-2 text-xs text-muted-foreground" data-supervisor-off>{C.off}</p> : null}
        {enabled && list ? <p className="px-3 pt-2 text-xs text-muted-foreground">{C.watching(list.watching)}</p> : null}
        {enabled && list && list.chats.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground" data-supervisor-empty>{C.empty}</p> : null}
        {enabled && list && list.chats.length > 0 ? (
          <ul aria-label={C.flagsAria} className="flex flex-col divide-y divide-border">
            {list.chats.map((c) => <FlagRow key={c.sessionId} chat={c} />)}
          </ul>
        ) : null}
      </Card>
      <Card>
        <SettingRow k="supervisorOff" more={C.settingsNote} changed={off.length > 0} defaultLabel="All on" onReset={() => { edited.current = true; setOff([]); save({ supervisorOff: [] }); }}
          below={(
            <ul>
              {SUPERVISOR.ids.map((id) => {
                const r = SUPERVISOR.rules[id];
                return (
                  <li key={id} data-setting-item={id} data-supervisor-setting={id} className="flex items-center gap-3 border-b border-border/70 py-2 last:border-b-0">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="type-ui">{`${r.word}: ${r.label}`}</span>
                      <span className="type-meta text-muted-foreground">{r.help}</span>
                    </span>
                    <Switch aria-label={`${r.word}: ${r.label}`} checked={supervisorRuleOn(id, off)} onChange={(e) => setRuleOn(id, e.target.checked)} />
                  </li>
                );
              })}
            </ul>
          )} />
        <SettingRow k="supervisorLimits" changed={Object.keys(limits).length > 0} defaultLabel="10 / 3 / 4" onReset={() => { edited.current = true; setLimits({}); save({ supervisorLimits: {} }); }}
          below={(
            <ul>
              {SUPERVISOR.ids.filter((id) => SUPERVISOR.rules[id].limits.max > 0).map((id) => {
                return (
                  <li key={id} data-setting-item={`${id}-limit`} className="border-b border-border/70 py-2 last:border-b-0">
                    <LimitInput id={id} value={limits[id] === undefined ? null : String(limits[id])} disabled={!supervisorRuleOn(id, off)} onCommit={(v) => setLimit(id, v === '' ? undefined : Number(v))} />
                  </li>
                );
              })}
            </ul>
          )} />
      </Card>
    </div>
  );
}

/** One threshold: commits on blur or Enter, empty puts the default back, a number outside the rule's range says so and is not saved. */
function LimitInput({ id, value, disabled, onCommit }: { id: SupervisorRuleId; value: string | null; disabled: boolean; onCommit(v: string): void }) {
  const C = SUPERVISOR.copy;
  const r = SUPERVISOR.rules[id];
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
      {bad ? <p role="alert" className="type-meta text-danger-text">{C.invalid(r.limits.min, r.limits.max)}</p> : null}
    </div>
  );
}

function FlagRow({ chat }: { chat: SupervisorChat }) {
  const C = SUPERVISOR.copy;
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[chat.sessionId]?.projectId);
  const st = chat.stats;
  const facts = [
    st.agentMs !== null && st.waitMs !== null ? `${C.waitingOnAgent} ${formatDuration(st.agentMs)} · ${C.waitingOnYou} ${formatDuration(st.waitMs)}` : null,
    `${C.burn}: ${st.burnUsdPerHour === null ? C.notMeasured : C.burnPerHour(formatUsd(st.burnUsdPerHour))}`,
    st.costUsd !== null && st.budgetUsd !== null ? `${formatUsd(st.costUsd)} / ${formatUsd(st.budgetUsd)}` : null,
  ].filter((x): x is string => x !== null);
  return (
    <li data-supervisor-chat={chat.sessionId} className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 truncate text-sm font-medium" title={`${chat.projectName} · ${chat.chatName}`}>{chat.projectName} · {chat.chatName}</span>
        {projectId ? <TextLink className="shrink-0" onClick={() => void actions.openChat(projectId, chat.sessionId)}>{C.open}</TextLink> : null}
      </div>
      <ul className="flex flex-col gap-0.5">
        {chat.flags.map((f) => (
          <li key={f.rule} data-supervisor-flag={f.rule} className="text-xs"><span className="font-medium text-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{SUPERVISOR.rules[f.rule].word}</span> <span className="text-muted-foreground">{f.text}</span></li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground" data-supervisor-facts>{facts.join(' · ')}</p>
    </li>
  );
}
