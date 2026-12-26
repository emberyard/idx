import { MCP } from '#config';
import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';
import { CircleAlert, Ellipsis, Plug, Power, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { McpServer } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { plural } from '../lib/format';
import { useClient } from '../store/context';
import { Badge, type BadgeTone, Button, DropdownMenu, EmptyState, IconButton, Loader, SkeletonList, Switch, toast, Tooltip } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { SettingRow } from './row';
import { useResync } from '../store/resync';

/*
 * ticket 201: the MCP servers a running Claude chat has (SDK mcpServerStatus), each with its state in plain words, its tool
 * count, the CLI's own error text, and Reconnect / Turn on / Turn off (SDK reconnectMcpServer, toggleMcpServer). Used by
 * Settings ▸ Connections and by the chat menu's "Tool servers (MCP)" dialog. A server that needs sign-in cannot be signed in
 * from here (the SDK has no method for it): the line says where.
 */
export const MCP_TONE: Readonly<Record<string, BadgeTone>> = { connected: 'ok', failed: 'danger', 'needs-auth': 'attn' };
export const needsAttention = (s: McpServer): boolean => s.status === 'failed' || s.status === 'needs-auth';

function detail(s: McpServer): string {
  if (s.error) return s.error;
  return [s.scope, s.status === 'connected' ? plural(s.toolCount, 'tool') : null, s.serverVersion ? `v${s.serverVersion}` : null].filter(Boolean).join(' · ');
}

/**
 * `variant="list"` is the chat menu's dialog (cards with buttons). `variant="rows"` is Settings ▸ Connections (ticket 1165): one settings row per server,
 * the row switch is Turn on / off (`mcp.toggle`) and the row ⋯ holds Reconnect (`mcp.reconnect`).
 */
export function McpServers({ sessionId, initial, reload = 0, variant = 'list' }: { sessionId: string | null; initial?: McpServer[] | undefined; reload?: number; variant?: 'list' | 'rows' }) {
  const client = useClient();
  const [servers, setServers] = useState<McpServer[] | null>(initial ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The chat asked about, or (when none is open) the most recent running Claude chat the host picked. */
  const [target, setTarget] = useState<string | null>(null);
  const gen = useRef(0);
  const busyTicket = useRef(0);
  const sync = useResync('mcp-servers');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const mine = ++gen.current;
    if (initial) return;
    let live = true;
    client.call('mcp.status', sessionId ? { sessionId } : {}).then(
      (r) => { if (live && mine === gen.current) { setServers(r.servers); setTarget(r.sessionId); setError(null); } },
      (e) => { if (live && mine === gen.current) setError(errorMessage(e)); },
    );
    return () => { live = false; };
  }, [client, sessionId, initial, reload, sync, again]);
  const act = async (s: McpServer, kind: 'reconnect' | 'on' | 'off') => {
    if (!target) return;
    const mine = gen.current;
    const session = target;
    const ticket = ++busyTicket.current;
    setBusy(s.name);
    try {
      const r = kind === 'reconnect' ? await client.call('mcp.reconnect', { sessionId: session, name: s.name }) : await client.call('mcp.toggle', { sessionId: session, name: s.name, enabled: kind === 'on' });
      if (mine !== gen.current) return;
      setServers(r.servers);
      const now = r.servers.find((x) => x.name === s.name);
      if (kind === 'reconnect') {
        if (now && now.status === 'connected') toast({ title: MCP.copy.reconnected(s.name), tone: 'success' });
        else toast({ title: MCP.copy.reconnectFailed(s.name), ...(now?.error ? { description: now.error } : {}), tone: 'warning' });
      }
    } catch (e) {
      toast({ title: kind === 'reconnect' ? MCP.copy.reconnectFailed(s.name) : MCP.copy.toggleFailed(s.name), description: errorMessage(e), tone: 'error' });
    } finally {
      if (ticket === busyTicket.current) setBusy(null);
    }
  };
  // A raw program error (e.g. "Cannot read properties of undefined") is not for the person; the host log keeps it.
  if (error) return <EmptyState compact centered icon={Plug} title={MCP.copy.statusFailedTitle} description={MCP.copy.statusFailed} action={<Button size="sm" variant="secondary" onClick={() => { setError(null); setServers(null); setAgain((n) => n + 1); }}>{MCP.copy.tryAgain}</Button>} />;
  if (servers === null) return <SkeletonList rows={3} label={SETTINGS_LOOK.copy.toolsLoading} />;
  if (!target) return <EmptyState compact centered icon={Plug} title="No chat is running" description={MCP.copy.emptyRunning} />;
  if (servers.length === 0) return <EmptyState compact centered icon={Plug} title={MCP.copy.none} />;
  if (variant === 'rows') {
    return (
      <ul aria-label={SETTINGS_LOOK.copy.toolsList} className="flex flex-col">
        {servers.map((s) => {
          const off = s.status === 'disabled';
          const pending = busy === s.name;
          const help = (
            <div className="flex flex-col gap-0.5">
              <p className={s.error ? 'break-words text-danger-text' : 'break-words'}>{s.error ? <CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : null}{detail(s)}</p>
              {MCP.statusHelp[s.status] ? <p>{MCP.statusHelp[s.status]}</p> : null}
              {s.status === 'connected' && s.toolNames && s.toolNames.length > 0
                ? <Tooltip bare label={s.toolNames.join(', ')}><p className="truncate type-code-inline">{s.toolNames.join(', ')}{s.toolCount > s.toolNames.length ? ', …' : ''}</p></Tooltip> : null}
            </div>
          );
          return (
            <li key={s.name} data-mcp-server={s.name} data-status={s.status} className="border-b border-border/70 last:border-b-0">
              <SettingRow label={s.name} legacyHelp={help}>
                <Badge tone={MCP_TONE[s.status] ?? 'neutral'}>{MCP.statusLabels[s.status] ?? s.status}</Badge>
                {pending ? <Loader /> : null}
                <Switch aria-label={`${off ? MCP.copy.enable : MCP.copy.disable} ${s.name}`} checked={!off} disabled={pending} onChange={() => void act(s, off ? 'on' : 'off')} />
                {off ? null : (
                  <DropdownMenu label={`${s.name} menu`} align="end"
                    entries={[{ kind: 'item', id: 'reconnect', label: MCP.copy.reconnect, icon: RefreshCw, disabled: pending, onSelect: () => void act(s, 'reconnect') }]}
                    trigger={(p) => <IconButton {...p} label={`${s.name}: more`} size="xs" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
                )}
              </SettingRow>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul aria-label={SETTINGS_LOOK.copy.toolsList} className="flex flex-col">
      {servers.map((s) => {
        const off = s.status === 'disabled';
        const pending = busy === s.name;
        return (
          <li key={s.name} data-mcp-server={s.name} data-status={s.status} className="flex flex-col gap-1 border-b border-border px-4 py-2 last:border-b-0">
            <div className="flex items-center gap-3">
              <BrandIcon id="mcp" size="icon" className="text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <Tooltip bare label={s.name}><p className="truncate text-sm font-medium">{s.name}</p></Tooltip>
                <Tooltip bare label={detail(s)}><p className={s.error ? 'truncate text-xs text-danger-text' : 'truncate text-xs text-muted-foreground'}>{s.error ? <CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : null}{detail(s)}</p></Tooltip>
              </div>
              <Badge tone={MCP_TONE[s.status] ?? 'neutral'}>{MCP.statusLabels[s.status] ?? s.status}</Badge>
              <div className="flex shrink-0 items-center gap-1">
                {off ? null : <Button size="sm" variant="secondary" disabled={pending} aria-label={`Reconnect ${s.name}`} onClick={() => void act(s, 'reconnect')}>{pending ? <Loader /> : <RefreshCw aria-hidden />}{pending ? MCP.copy.reconnecting : MCP.copy.reconnect}</Button>}
                <Button size="sm" variant="ghost" disabled={pending} aria-label={`${off ? MCP.copy.enable : MCP.copy.disable} ${s.name}`} onClick={() => void act(s, off ? 'on' : 'off')}><Power aria-hidden />{off ? MCP.copy.enable : MCP.copy.disable}</Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{MCP.statusHelp[s.status] ?? ''}</p>
            {s.status === 'connected' && s.toolNames && s.toolNames.length > 0
              ? <Tooltip bare label={s.toolNames.join(', ')}><p className="truncate type-code-inline text-muted-foreground">{s.toolNames.join(', ')}{s.toolCount > s.toolNames.length ? ', …' : ''}</p></Tooltip> : null}
          </li>
        );
      })}
    </ul>
  );
}
