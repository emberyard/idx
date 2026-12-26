import { FailedLine } from '../ui/FailedLine';
import { CHAT_INFO, MCP } from '#config';
import { useEffect, useMemo, useState } from 'react';
import type { McpServer } from '../host/rpc';
import { allCalls } from '../details/itemKinds';
import { useChatFacts } from '../details/useChatItems';
import { cn } from '../lib/cn';
import { errorMessage } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, toast, Truncate } from '../ui';
import { usedInChat } from './infoModel';
import { Note, useCapped, useChatCli } from './shared';
import { useResync } from '../store/resync';

function useMcpServers(sessionId: string, wanted: boolean): { servers: McpServer[] | null; running: boolean; reading: boolean; error: string | null; reload: () => void } {
  const client = useClient();
  const [state, setState] = useState<{ servers: McpServer[] | null; running: boolean; reading: boolean; error: string | null }>({ servers: null, running: false, reading: true, error: null });
  const [n, setN] = useState(0);
  const live = useIdx((s) => s.live[sessionId] === true);
  const sync = useResync('chat-connectors');
  useEffect(() => {
    if (!wanted) return undefined;
    let on = true;
    client.call('mcp.status', { sessionId }).then(
      (r) => { if (on) setState({ servers: r.sessionId === sessionId ? r.servers : null, running: r.sessionId === sessionId, reading: false, error: null }); },
      (e) => { if (on) setState({ servers: null, running: false, reading: false, error: `${CHAT_INFO.connectors.failed} ${errorMessage(e)}`.trim() }); },
    );
    return () => { on = false; };
  }, [client, sessionId, wanted, live, n, sync]);
  // ticket 2017: Try again shows it is reading again, not the old error.
  return { ...state, reload: () => { setState((s) => ({ ...s, error: null, reading: true })); setN((x) => x + 1); } };
}

/** A dot only where something needs you: amber for a server that waits on a sign-in, red for a failed one. A server that works shows no dot. */
const STATUS_DOT: Readonly<Record<string, string>> = { connected: 'bg-transparent', failed: 'bg-danger', 'needs-auth': 'bg-attn', pending: 'bg-muted-foreground', disabled: 'bg-transparent ring-1 ring-inset ring-border' };

const needsYou = (s: McpServer): boolean => s.status === 'needs-auth' || s.status === 'failed';

/** Tool servers as rows: name, state, number of tools; a quiet Sign in or Reconnect where the app already offers one. Needs-you servers first. */
export function ServerList({ sessionId, servers, onChanged }: { sessionId: string; servers: readonly McpServer[]; onChanged: () => void }) {
  const client = useClient();
  const [busy, setBusy] = useState<string | null>(null);
  const sorted = useMemo(() => [...servers].sort((a, b) => Number(needsYou(b)) - Number(needsYou(a))), [servers]);
  const capped = useCapped(sorted);
  const T = CHAT_INFO.toolsTab;
  const reconnect = async (s: McpServer) => {
    setBusy(s.name);
    try { await client.call('mcp.reconnect', { sessionId, name: s.name }); onChanged(); } catch (e) { toast({ title: MCP.copy.reconnectFailed(s.name), description: errorMessage(e), tone: 'error' }); } finally { setBusy(null); }
  };
  const total = servers.reduce((n, s) => n + (s.status === 'connected' ? s.toolCount : 0), 0);
  return (
    <div className="flex flex-col">
      <ul className="flex flex-col">
        {capped.shown.map((s) => (
          <li key={s.name} data-server={s.name} data-status={s.status} className="flex min-h-control-sm items-center gap-2 text-sm">
            <span aria-hidden className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted-foreground')} />
            <Truncate text={s.name} full={MCP.statusHelp[s.status] ?? s.error ?? undefined} className="min-w-0 text-foreground" />
            <span data-server-state className="shrink-0 type-caption text-subtle-foreground">{T.state[s.status] ?? MCP.statusLabels[s.status] ?? s.status}</span>
            <span className="ml-auto flex shrink-0 items-center gap-2 text-muted-foreground tabular-nums">
              {s.status === 'needs-auth' ? (
                <Button size="sm" variant="quiet" onClick={() => toast({ title: CHAT_INFO.connectors.signIn, description: CHAT_INFO.connectors.signInHow, tone: 'neutral' })}>{CHAT_INFO.connectors.signIn}</Button>
              ) : s.status === 'failed' ? (
                <Button size="sm" variant="quiet" disabled={busy === s.name} onClick={() => void reconnect(s)}>{CHAT_INFO.connectors.reconnect}</Button>
              ) : null}
              <span data-server-tools>{s.status === 'connected' && s.toolCount > 0 ? T.tools(s.toolCount) : T.noToolsYet}</span>
            </span>
          </li>
        ))}
      </ul>
      {capped.hidden > 0 ? <div><Button size="sm" variant="quiet" data-tools-show-all aria-expanded={capped.all} onClick={capped.toggle}>{capped.all ? CHAT_INFO.tabs.showLess : CHAT_INFO.tabs.showAll(sorted.length)}</Button></div> : null}
      {total > 0 ? <p data-tools-total className="py-1 type-meta text-subtle-foreground">{T.total(total)}</p> : null}
    </div>
  );
}

/** ticket 2006: nothing for the Tools tab to show: no step used a tool and no tool server is listed; null while the servers are being read. */
export function useToolsEmpty(sessionId: string): boolean | null {
  const { key } = useChatCli(sessionId);
  const claude = key === 'claude';
  const { servers, reading, error } = useMcpServers(sessionId, claude);
  const items = useChatFacts(sessionId);
  const used = useMemo(() => usedInChat(allCalls(items).map((c) => c.call)), [items]);
  const nothing = used.tools.length === 0 && used.servers.length === 0 && !error && (servers?.length ?? 0) === 0;
  return nothing && claude && reading ? null : nothing;
}

/** The Tools tab: the chat's tool servers and how many steps used a tool. */
export function ToolsPart({ sessionId }: { sessionId: string }) {
  const { key, name } = useChatCli(sessionId);
  const claude = key === 'claude';
  const { servers, running, reading, error, reload } = useMcpServers(sessionId, claude);
  // A chat that is not running still lists the servers it used, instead of "start the chat".
  const items = useChatFacts(sessionId);
  const used = useMemo(() => usedInChat(allCalls(items).map((c) => c.call)), [items]);
  const steps = used.tools.reduce((n, r) => n + r.count, 0) + used.servers.reduce((n, r) => n + r.count, 0);
  // The chat used servers the host does not list (not running, or running with none loaded): name the ones it used, never "none" under a count.
  const hostNone = running && servers !== null && servers.length === 0;
  const idleUsed = claude && !error && (!running || hostNone) && used.servers.length > 0;
  return (
    <section aria-label={CHAT_INFO.toolsTab.title} data-info-tools className="flex flex-col gap-1">
      <div>
        {!claude ? <Note>{CHAT_INFO.connectors.notReported(name)}</Note>
          : error ? <FailedLine text={error} onRetry={reload} className="py-1" />
          : idleUsed ? (
            <>
              <ul data-testid="info-servers-used" className="flex flex-col">
                {used.servers.map((x) => <li key={x.name} className="flex h-7 items-center text-sm text-foreground"><Truncate text={x.name} /></li>)}
              </ul>
              {running ? null : <Note>{CHAT_INFO.connectors.usedNotRunning(used.servers.length)}</Note>}
            </>
          )
          : reading && !running ? <Note>{CHAT_INFO.connectors.reading}</Note>
          : !running ? <Note>{CHAT_INFO.connectors.notRunning}</Note>
          : servers && servers.length === 0 ? <Note>{CHAT_INFO.connectors.none}</Note>
          : servers ? <ServerList sessionId={sessionId} servers={servers} onChanged={reload} /> : null}
      </div>
      <p data-tools-used className="type-meta text-muted-foreground">{CHAT_INFO.toolsTab.usedSteps(steps)}</p>
    </section>
  );
}
