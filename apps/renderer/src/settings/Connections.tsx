import { MCP } from '#config';
import { Plug, RefreshCw } from 'lucide-react';
import type { McpServer } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { AsyncBoundary, Badge, type BadgeTone, Button, EmptyState, SkeletonList } from '../ui';
import { Card } from './parts';

const TONE: Readonly<Record<string, BadgeTone>> = { connected: 'success', failed: 'error', 'needs-auth': 'warning' };

function detail(s: McpServer): string {
  if (s.error) return s.error;
  const tools = s.toolCount === 1 ? '1 tool' : `${s.toolCount} tools`;
  return [s.scope, s.status === 'connected' ? tools : null, s.serverVersion ? `v${s.serverVersion}` : null].filter(Boolean).join(' · ');
}

/**
 * Settings ▸ Connections (audit Later): the MCP servers a running Claude session sees, read-only. They come from the
 * user's Claude Code configuration, so adding or removing one happens there.
 */
export function Connections() {
  const client = useClient();
  const sessionId = useIdx(selectActiveSessionId);
  const status = useAsync(() => client.call('mcp.status', sessionId ? { sessionId } : {}), [sessionId]);
  const none = status.data?.sessionId === null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <p className="flex-1 text-sm text-muted-foreground">MCP servers from your Claude Code settings, as a running session sees them. Add or remove them with <code className="font-mono text-xs">claude mcp</code> or a project&apos;s <code className="font-mono text-xs">.mcp.json</code>.</p>
        <Button size="sm" variant="outline" onClick={status.retry} disabled={status.status === 'loading'}><RefreshCw aria-hidden />Refresh</Button>
      </div>
      <AsyncBoundary status={status.status} error={status.error} isEmpty={!status.data || status.data.servers.length === 0} onRetry={status.retry}
        errorTitle="MCP status didn't load" skeleton={<SkeletonList rows={3} label="Loading MCP servers" />}
        empty={none
          ? <EmptyState compact icon={Plug} title="No Claude session is running" description="Open or start a Claude session to see its MCP servers." />
          : <EmptyState compact icon={Plug} title="No MCP servers configured" description="This session's Claude Code has no MCP servers." />}>
        <Card>
          <ul aria-label="MCP servers">
            {(status.data?.servers ?? []).map((s) => (
              <li key={s.name} className="flex min-h-row-slim items-center gap-3 border-b border-border px-4 py-1.5 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className={s.error ? 'truncate text-xs text-error-foreground' : 'truncate text-xs text-muted-foreground'}>{detail(s)}</p>
                </div>
                <Badge tone={TONE[s.status] ?? 'neutral'}>{MCP.statusLabels[s.status] ?? s.status}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      </AsyncBoundary>
    </div>
  );
}
