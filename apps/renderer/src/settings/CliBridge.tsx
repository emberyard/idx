import { AGENT_CHOICE_LABEL, CLI_BRIDGE, SETTING_HOMES } from '#config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { ORCH_MCP, SCOPED_COPY, SCOPED_DEAD_GROUPS } from '@idx/protocol/config-control';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
import { TriangleAlert } from 'lucide-react';
import type { CliBridgeChange, CliBridgeState, HostSettings } from '@idx/protocol/schemas';
import { useEffect, useId, useState } from 'react';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { setLab, useLab } from '../store/labs';
import { Badge, Button, FoldToggle, Switch, toast, Tooltip } from '../ui';
import { KeySwitchRow } from './KeySwitchRow';
import { useSettingReveal } from './reveal';
import { Section, SettingRow } from './row';

type Group = NonNullable<CliBridgeState['groups']>[number];
/** Phase 2: the person reads what an agent did in the tool's own title, not its id. */
const TOOL_TITLES = new Map(CONTROL_TOOLS.map((t) => [t.name, t.title]));
const toolTitle = (name: string): string => TOOL_TITLES.get(name) ?? name;
const agentLabel = (cli: string): string => (AGENT_CHOICE_LABEL as Record<string, string>)[cli] ?? cli;
type AuditRow = NonNullable<CliBridgeState['audit']>[number];
/** The calling chat is said once for a run of its calls; a long title is cut. */
const sameCaller = (prev: AuditRow | undefined, a: AuditRow): boolean => prev !== undefined && prev.verified && a.verified && prev.caller === a.caller;
const callerName = (a: AuditRow): string => (a.verified ? clipTitle(a.callerTitle ?? a.caller ?? '') : ORCH_MCP.auditUnverified);
const clipTitle = (s: string): string => (s.length <= ORCH_MCP.callerTitleChars ? s : `${s.slice(0, ORCH_MCP.callerTitleChars - 1).trimEnd()}…`);
/** A refusal is the app doing its job (quiet); waiting on the person is amber; a failure is red. */
const outcomeTone = (code: string): 'neutral' | 'attn' | 'danger' => (code === 'needs_person' ? 'attn' : code === 'failed' || code === 'not_running' ? 'danger' : 'neutral');
/** A change can be undone when the host recorded how (or it is a setting change from before ticket 932), and it was not undone yet. */
const undoable = (c: CliBridgeChange): boolean => c.undoneAt === undefined && (c.undo !== undefined || c.tool === undefined);
const homeHelp = (k: string): string => { const h = SETTING_HOMES[k]; return h?.kind === 'setting' ? h.help : ''; };
const changeLabel = (c: CliBridgeChange): string => c.what ?? `${c.key}: ${String(c.from)} → ${String(c.to)}`;

/**
 * Tickets 831, 932 and 1165: Settings ▸ Connections ▸ "Let agents talk to the app". The master switch is the Labs switch (Off by default); under it one
 * switch per key (Project memory, then Read, Chat titles, Change settings, Run chats, Act for me), the exact command to copy and the tools per group
 * (folded), then every change a CLI made, with Undo where it can be undone. The host enforces all of it; this only shows and flips it. The heading ⋯ holds
 * "Reset switches…", which asks first and names what changes (it takes the app back to Read only).
 */
export function CliBridge() {
  const C = CLI_BRIDGE.copy;
  const client = useClient();
  const lab = useLab(CLI_BRIDGE.labId);
  const on = lab.state !== 'off';
  const [nonce, setNonce] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [allAudit, setAllAudit] = useState(false);
  const auditId = useId();
  const accessId = useId();
  const toolsId = useId();
  const data = useAsync(() => client.call('mcp.state', {}), [client, on, nonce]);
  const st = data.data;
  const refresh = () => setNonce((n) => n + 1);
  const decide = async (id: string, decision: 'keep' | 'dismiss') => {
    await client.call('mcp.memory.decide', { id, decision }).then(() => toast({ title: decision === 'keep' ? ORCH_MCP.memoryKept : ORCH_MCP.memoryDismissed }), () => toast({ title: C.saveFailed, tone: 'error' }));
    refresh();
  };
  const flip = async (g: Group, value: boolean) => {
    await client.call('settings.set', { [g.setting]: value }).catch(() => toast({ title: C.saveFailed, tone: 'error' }));
    refresh();
  };
  const resetSwitches = async (groups: Group[]) => {
    await client.call('settings.reset', { keys: groups.map((g) => g.setting as keyof HostSettings) }).then(() => toast({ title: C.switchesReset }), () => toast({ title: C.saveFailed, tone: 'error' }));
    refresh();
  };
  const undo = (id: string) => {
    client.call('mcp.undo', { id }).then(() => { toast({ title: C.undone }); refresh(); }, () => { toast({ title: C.undoFailed, tone: 'error' }); refresh(); });
  };
  // ticket 1334: "Act for me" does nothing for an agent (its tool server is scoped), so it is not shown as a switch; ticket 1747 brought "Change settings" back.
  const groups = (st?.groups ?? []).filter((g) => g.id !== 'orchestrate' && !SCOPED_DEAD_GROUPS.includes(g.id));
  const differing = groups.filter((g) => !g.isDefault);
  const label = (g: Group): string => g.label;
  /** What the reset changes, said once: "Chat titles and text: on → off". */
  const namesChange = differing.map((g) => `${label(g)}: ${g.on ? 'on' : 'off'} → ${g.on ? 'off' : 'on'}`).join('; ');
  const menu = on && st ? [{ kind: 'item' as const, id: 'reset-switches', label: `${C.resetSwitches}…`, disabled: differing.length === 0, onSelect: () => setConfirm(true) }] : undefined;
  const dangerous = (g: Group) => g.id === 'dangerous';
  // ticket 1327: the per-kind switches are one closed row; a search result or a link that names one of them opens it.
  const [accessOpen, setAccessOpen] = useState(false);
  const wantedKey = useSettingReveal((s) => s.target?.key);
  const wantsAccess = wantedKey !== undefined && groups.some((g) => g.setting === wantedKey);
  useEffect(() => { if (wantsAccess) setAccessOpen(true); }, [wantsAccess]);
  return (
    <>
      <Section name={C.section} title={C.section} more={C.blurb} {...(menu ? { menu } : {})}>
        <SettingRow label={C.master} {...(on ? {} : { help: C.masterOff })}>
          <Switch aria-label={C.master} checked={on} onChange={(e) => { void setLab({ id: CLI_BRIDGE.labId, state: e.target.checked ? 'on' : 'off' }); }} />
        </SettingRow>
        {on && st ? (
          <>
            {confirm ? (
              <div role="alertdialog" aria-label={C.resetSwitches} data-testid="reset-switches-confirm" className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 type-ui">
                <span className="min-w-0 flex-1">{C.resetSwitchesHelp} <span className="text-muted-foreground">{namesChange}</span></span>
                <span className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
                  <Button size="sm" variant="danger" solid onClick={() => { setConfirm(false); void resetSwitches(groups); }}>{C.resetSwitches}</Button>
                </span>
              </div>
            ) : null}
            <KeySwitchRow k="projectMemory" checked={st.projectMemory !== false}
              onChange={(v) => { void client.call('settings.set', { projectMemory: v }).then(refresh, () => toast({ title: C.saveFailed, tone: 'error' })); }}
              switchProps={{ 'data-project-memory': true }} />
            <div data-cli-access className="border-b border-border/70 px-4 py-1">
              <FoldToggle open={accessOpen} controls={accessId} data-cli-access-toggle onToggle={() => setAccessOpen(!accessOpen)} className="h-10 w-full gap-2 text-left">
                <span className="shrink-0 text-foreground">{C.accessTitle}</span>
                <span className="min-w-0 truncate tabular-nums">{C.accessSummary(groups.filter((g) => g.on).length, groups.length)}</span>
                {groups.filter((g) => dangerous(g) && g.on).map((g) => <span key={g.id} data-cli-access-danger className="flex shrink-0 items-center gap-1 text-danger-text"><TriangleAlert aria-hidden className="size-icon-sm" />{C.accessDanger(g.label)}</span>)}
              </FoldToggle>
            </div>
            {accessOpen ? <div id={accessId}><p data-cli-only-you className="border-b border-border/70 px-4 py-2 type-meta text-muted-foreground">{SCOPED_COPY.onlyYou}</p>{groups.map((g) => (
              <KeySwitchRow key={g.id} k={g.setting} checked={g.on} onChange={(v) => { void flip(g, v); }} switchProps={{ 'data-cli-group': g.id }}
                {...(dangerous(g) ? { legacyHelp: <><span className="font-medium text-foreground" data-cli-group-risk><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.actsAsYou}</span> {homeHelp(g.setting)}</> } : {})} />
            ))}<p data-cli-master-note className="px-4 py-2 type-meta text-muted-foreground">{MASTER_CHAT.master.copy.toolboxNote}</p></div> : null}
            <SettingRow label={C.command} help={C.commandHelp}>
              {/* ticket 1899: the command is copied, not read; the hover shows it. */}
              <Tooltip label={st.command}><Button data-cli-bridge-command={st.command} size="sm" variant="secondary" onClick={() => { void navigator.clipboard?.writeText(st.command).then(() => toast({ title: C.copied }), () => toast({ title: C.copyFailed, tone: 'error' })); }}>{C.copyCommand}</Button></Tooltip>
            </SettingRow>
            <div className="border-b border-border/70 px-4 py-2 last:border-b-0">
              <FoldToggle open={toolsOpen} controls={toolsId} onToggle={() => setToolsOpen(!toolsOpen)}>{`${C.toolsTitle} (${st.tools.length})`}</FoldToggle>
              {toolsOpen ? (
                <div id={toolsId} className="flex flex-col gap-1 pt-1 type-meta text-muted-foreground">
                  <p>{C.toolsHint}</p>
                  {groups.map((g) => {
                    const tools = st.tools.filter((t) => t.group === g.id);
                    return tools.length === 0 ? null : (
                      <p key={g.id}><span className="text-foreground">{`${g.label} · ${C.toolsByGroup(tools.length)}`}</span> {tools.map((t) => t.title ?? t.name).join(', ')}</p>
                    );
                  })}
                  {st.tools.some((t) => t.group === undefined) ? <p><span className="text-foreground">{C.toolsTitle}</span> {st.tools.filter((t) => t.group === undefined).map((t) => t.name).join(', ')}</p> : null}
                  {st.later.length > 0 ? <p><span className="text-foreground">{C.laterTitle}</span> {st.later.join(', ')}</p> : null}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </Section>
      {/* ticket 1327: a log with nothing in it is not drawn (three headings over three empty cards); each appears with its first entry. */}
      {on && st && st.changes.length > 0 ? (
        <Section name={C.changesTitle} title={C.changesTitle}>
          {st.changes.map((c) => (
            <SettingRow key={c.id} label={changeLabel(c)} legacyHelp={c.caller ? `${relativeAge(Date.now() - c.at)} · ${C.fromChat}` : relativeAge(Date.now() - c.at)}>
              {c.undoneAt !== undefined ? <span className="type-meta text-muted-foreground">{C.undone}</span>
                : undoable(c) ? <Button size="sm" variant="secondary" onClick={() => undo(c.id)}>{C.undo}</Button> : null}
            </SettingRow>
          ))}
        </Section>
      ) : null}
      {on && st?.memoryPending && st.memoryPending.length > 0 ? (
        <Section name={ORCH_MCP.memoryTitle} title={ORCH_MCP.memoryTitle} more={ORCH_MCP.memoryHelp}>
          {st.memoryPending.map((m) => (
            <SettingRow key={m.id} label={m.text} attrs={{ 'data-memory-suggestion': m.id }}
              legacyHelp={[m.scope === 'project' && m.project ? m.project : ORCH_MCP.scope[m.scope], m.why, m.cli ? `${ORCH_MCP.suggestedBy} ${agentLabel(m.cli)}` : null, relativeAge(Date.now() - m.createdAt)].filter(Boolean).join(' · ')}>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => decide(m.id, 'dismiss')}>{ORCH_MCP.memoryDismiss}</Button>
                <Button size="sm" variant="secondary" onClick={() => decide(m.id, 'keep')}>{ORCH_MCP.memoryKeep}</Button>
              </div>
            </SettingRow>
          ))}
        </Section>
      ) : null}
      {on && st?.audit && st.audit.length > 0 ? (
        <Section name={ORCH_MCP.auditTitle} title={ORCH_MCP.auditTitle} more={ORCH_MCP.auditHelp}>
          {(allAudit ? st.audit : st.audit.slice(0, ORCH_MCP.auditShownFirst)).map((a, i, rows) => (
            <SettingRow key={a.id} label={toolTitle(a.tool)} attrs={{ 'data-agent-call': a.tool }}
              legacyHelp={[...(sameCaller(rows[i - 1], a) ? [] : [callerName(a), a.callerCli ? agentLabel(a.callerCli) : null]), a.count > 1 ? ORCH_MCP.auditTimes(a.count) : null, relativeAge(Date.now() - a.at)].filter(Boolean).join(' · ')}>
              {a.outcome === 'ok' ? null : <Badge tone={outcomeTone(a.outcome)}>{ORCH_MCP.outcome[a.outcome] ?? a.outcome}</Badge>}
            </SettingRow>
          ))}
          {st.audit.length > ORCH_MCP.auditShownFirst ? (
            <div className="px-4 py-2">
              <FoldToggle open={allAudit} controls={auditId} onToggle={() => setAllAudit(!allAudit)}>{allAudit ? ORCH_MCP.auditShowFewer : ORCH_MCP.auditShowAll(st.audit.length)}</FoldToggle>
            </div>
          ) : null}
        </Section>
      ) : null}
    </>
  );
}
