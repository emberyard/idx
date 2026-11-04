import { MCP } from '#config';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button } from '../ui';
import { Card } from './parts';
import { McpServers } from './McpServers';
import { JiraCard } from './JiraCard';
import { PastChatsToolsCard } from './PastChatsSettings';
import { CliBridge } from './CliBridge';
import { ConnectionsOverview } from './ConnectionsOverview';

/**
 * Settings ▸ Connections (audit Later, ticket 201): the MCP servers a running Claude chat sees, with Reconnect and Turn on /
 * off per server. They come from the user's Claude Code configuration, so adding or removing one happens there.
 */
export function Connections() {
  const sessionId = useIdx(selectActiveSessionId);
  const kind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const [reload, setReload] = useState(0);
  return (
    <div className="flex flex-col gap-3">
      <ConnectionsOverview reload={reload} />
      <div className="flex items-start gap-3">
        <p className="flex-1 text-sm text-muted-foreground">{MCP.copy.title}: from your Claude Code settings, as the open chat sees them. Add or remove them with <code className="font-mono text-xs">claude mcp</code> or a project&apos;s <code className="font-mono text-xs">.mcp.json</code>.</p>
        <Button size="sm" variant="outline" onClick={() => setReload((n) => n + 1)}><RefreshCw aria-hidden />Refresh</Button>
      </div>
      <Card>
        {/* a Gemini or Antigravity chat has no MCP list here: the host picks the most recent running Claude chat instead */}
        <McpServers sessionId={kind === 'claude' ? sessionId : null} reload={reload} />
      </Card>
      <JiraCard />
      <PastChatsToolsCard />
      <CliBridge />
    </div>
  );
}
