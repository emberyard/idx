import { CLI_BRIDGE } from '#config';
import { TriangleAlert } from 'lucide-react';
import { PROJECT_MEMORY } from '@idx/protocol/config-control';
import type { CliBridgeChange, CliBridgeState, HostSettings } from '@idx/protocol/schemas';
import { useState } from 'react';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { setLab, useLab } from '../store/labs';
import { Button, Switch, toast } from '../ui';
import { Advanced, Card, Row, Section } from './parts';

type Group = NonNullable<CliBridgeState['groups']>[number];
/** A change can be undone when the host recorded how (or it is a setting change from before ticket 932), and it was not undone yet. */
const undoable = (c: CliBridgeChange): boolean => c.undoneAt === undefined && (c.undo !== undefined || c.tool === undefined);
const changeLabel = (c: CliBridgeChange): string => c.what ?? `${c.key}: ${String(c.from)} → ${String(c.to)}`;

/**
 * Tickets 831 and 932: Settings ▸ Connections ▸ "Let CLIs talk to the app". The master switch is the Labs switch (Off by default); under
 * it one switch per group (Read, Chat titles and text, Change settings, Run chats, Act for me) with Reset, the exact command to copy, the
 * tools per group (folded), and every change a CLI made, with Undo where it can be undone. The host enforces all of it; this only shows
 * and flips it. Nothing here asks the person to approve a CLI's call: a switch is the whole decision.
 */
export function CliBridge() {
  const C = CLI_BRIDGE.copy;
  const client = useClient();
  const lab = useLab(CLI_BRIDGE.labId);
  const on = lab.state !== 'off';
  const [nonce, setNonce] = useState(0);
  const data = useAsync(() => client.call('mcp.state', {}), [client, on, nonce]);
  const st = data.data;
  const refresh = () => setNonce((n) => n + 1);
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
  const groups = st?.groups ?? [];
  return (
    <Section title={C.section}>
      <p className="text-sm text-muted-foreground">{C.blurb}</p>
      <Card>
        <Row label={C.master} description={on ? undefined : C.masterOff}>
          <Switch aria-label={C.master} checked={on} onChange={(e) => { void setLab({ id: CLI_BRIDGE.labId, state: e.target.checked ? 'on' : 'off' }); }} />
        </Row>
      </Card>
      {on && st ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h3 className="card-title">{C.switchesTitle}</h3>
            {groups.some((g) => !g.isDefault) ? (
              <Button size="sm" variant="ghost" title={C.resetSwitchesHelp} onClick={() => { void resetSwitches(groups); }}>{C.resetSwitches}</Button>
            ) : null}
          </div>
          <Card>
            <Row label={PROJECT_MEMORY.copy.label} description={PROJECT_MEMORY.copy.help} compact>
              <Switch aria-label={PROJECT_MEMORY.copy.label} data-project-memory checked={st.projectMemory !== false} onChange={(e) => { void client.call('settings.set', { projectMemory: e.target.checked }).then(refresh, () => toast({ title: C.saveFailed, tone: 'error' })); }} />
            </Row>
            {groups.map((g) => (
              <Row key={g.id} label={g.label} compact
                description={g.id === 'dangerous' ? <><span className="font-medium text-foreground" data-cli-group-risk><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.actsAsYou}</span> {g.help}</> : g.help}>
                <Switch aria-label={g.label} data-cli-group={g.id} checked={g.on} onChange={(e) => { void flip(g, e.target.checked); }} />
              </Row>
            ))}
          </Card>
          <Card>
            <Row label={C.command} description={C.commandHelp}>
              <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(st.command).then(() => toast({ title: C.copied }), () => toast({ title: C.copyFailed, tone: 'error' })); }}>{C.copyCommand}</Button>
            </Row>
            <div className="border-b border-border px-4 py-2"><code data-cli-bridge-command className="block break-all font-mono text-xs">{st.command}</code></div>
            <Advanced id="cli-bridge-tools" label={`${C.toolsTitle} (${st.tools.length})`} hint={C.toolsHint}>
              {groups.map((g) => {
                const tools = st.tools.filter((t) => t.group === g.id);
                return tools.length === 0 ? null : (
                  <Row key={g.id} label={`${g.label} · ${C.toolsByGroup(tools.length)}`} description={tools.map((t) => t.title ?? t.name).join(', ')} compact>{null}</Row>
                );
              })}
              {st.tools.some((t) => t.group === undefined) ? <Row label={C.toolsTitle} description={st.tools.filter((t) => t.group === undefined).map((t) => t.name).join(', ')} compact>{null}</Row> : null}
              {st.later.length > 0 ? <Row label={C.laterTitle} description={st.later.join(', ')} compact>{null}</Row> : null}
            </Advanced>
          </Card>
        </>
      ) : null}
      {on && st ? (
        <>
          <h3 className="card-title">{C.changesTitle}</h3>
          <Card>
            {st.changes.length === 0 ? <Row label={C.noChanges} compact>{null}</Row> : st.changes.map((c) => (
              <Row key={c.id} label={changeLabel(c)} description={c.caller ? `${relativeAge(Date.now() - c.at)} · ${C.fromChat}` : relativeAge(Date.now() - c.at)} compact>
                {c.undoneAt !== undefined ? <span className="text-xs text-muted-foreground">{C.undone}</span>
                  : undoable(c) ? <Button size="sm" variant="outline" onClick={() => undo(c.id)}>{C.undo}</Button> : null}
              </Row>
            ))}
          </Card>
        </>
      ) : null}
    </Section>
  );
}
