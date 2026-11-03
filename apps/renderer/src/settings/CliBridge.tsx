import { CLI_BRIDGE } from '#config';
import { useState } from 'react';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { setLab, useLab } from '../store/labs';
import { Button, Switch, toast } from '../ui';
import { Card, Row, Section } from './parts';

/**
 * Ticket 831: Settings ▸ Connections ▸ "Let CLIs talk to the app". The master switch is the Labs switch (Off by default); under it the
 * read, settings-write and chat-title switches, the exact command to copy, the tools, what is coming later, and every change a CLI made
 * with Undo. The host enforces all of it; this only shows and flips it.
 */
export function CliBridge() {
  const C = CLI_BRIDGE.copy;
  const client = useClient();
  const lab = useLab(CLI_BRIDGE.labId);
  const on = lab.state !== 'off';
  const [nonce, setNonce] = useState(0);
  const data = useAsync(() => client.call('mcp.state', {}), [client, on, nonce]);
  const st = data.data;
  const flip = async (patch: { mcpReadTools?: boolean; mcpWriteSettings?: boolean; mcpReadChats?: boolean }) => {
    await client.call('settings.set', patch).catch(() => toast({ title: C.saveFailed, tone: 'error' }));
    setNonce((n) => n + 1);
  };
  const undo = (id: string) => {
    client.call('mcp.undo', { id }).then(() => { toast({ title: C.undone }); setNonce((n) => n + 1); }, () => { toast({ title: C.undoFailed, tone: 'error' }); setNonce((n) => n + 1); });
  };
  return (
    <Section title={C.section}>
      <p className="text-sm text-muted-foreground">{C.blurb}</p>
      <Card>
        <Row label={C.master} description={on ? undefined : C.masterOff}>
          <Switch aria-label={C.master} checked={on} onChange={(e) => { void setLab({ id: CLI_BRIDGE.labId, state: e.target.checked ? 'on' : 'off' }); }} />
        </Row>
        {on && st ? (
          <>
            <Row label={C.readTools} description={C.readToolsHelp} compact><Switch aria-label={C.readTools} checked={st.readTools} onChange={(e) => { void flip({ mcpReadTools: e.target.checked }); }} /></Row>
            <Row label={C.writeSettings} description={C.writeSettingsHelp} compact><Switch aria-label={C.writeSettings} checked={st.writeSettings} onChange={(e) => { void flip({ mcpWriteSettings: e.target.checked }); }} /></Row>
            <Row label={C.readChats} description={C.readChatsHelp} compact><Switch aria-label={C.readChats} checked={st.readChats} onChange={(e) => { void flip({ mcpReadChats: e.target.checked }); }} /></Row>
            <Row label={C.command} description={C.commandHelp}>
              <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(st.command).then(() => toast({ title: C.copied }), () => toast({ title: C.copyFailed, tone: 'error' })); }}>{C.copyCommand}</Button>
            </Row>
            <div className="border-b border-border px-4 py-2"><code data-cli-bridge-command className="block break-all font-mono text-xs">{st.command}</code></div>
            <Row label={C.toolsTitle} compact>{null}</Row>
            {st.tools.map((t) => <Row key={t.name} label={t.name} description={t.help} compact>{null}</Row>)}
            <Row label={C.allowedTitle} description={st.allowed.map((a) => a.key).join(', ')} compact>{null}</Row>
            <Row label={C.laterTitle} description={st.later.join(', ')} compact>{null}</Row>
          </>
        ) : null}
      </Card>
      {on && st ? (
        <>
          <h3 className="text-sm font-medium">{C.changesTitle}</h3>
          <Card>
            {st.changes.length === 0 ? <Row label={C.noChanges} compact>{null}</Row> : st.changes.map((c) => (
              <Row key={c.id} label={`${c.key}: ${String(c.from)} → ${String(c.to)}`} description={relativeAge(c.at)} compact>
                {c.undoneAt !== undefined ? <span className="text-xs text-muted-foreground">{C.undone}</span> : <Button size="sm" variant="outline" onClick={() => undo(c.id)}>{C.undo}</Button>}
              </Row>
            ))}
          </Card>
        </>
      ) : null}
    </Section>
  );
}
