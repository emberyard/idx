import { MCP } from '#config';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, Card as KitCard } from '../ui';
import { CliBridge } from './CliBridge';
import { ConnectionsOverview } from './ConnectionsOverview';
import { JiraCard } from './JiraCard';
import { McpServers } from './McpServers';
import { PageActions } from './pages/headSlot';
import { PastChatsToolsCard } from './RecallToolsRow';
import { Section, Sections } from './row';

/**
 * Settings ▸ Connections (audit Later, ticket 201; rows, ticket 1165): the MCP servers a running Claude chat sees (a switch and ⋯ Reconnect per server),
 * Jira, what CLIs may do in the app, and the past-chats tools. Servers come from the user's Claude Code configuration, so adding or removing one happens there.
 * Refresh sits in the page head.
 */
export function Connections() {
  const sessionId = useIdx(selectActiveSessionId);
  const kind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const [reload, setReload] = useState(0);
  return (
    <Sections>
      <PageActions><Button size="sm" variant="secondary" onClick={() => setReload((n) => n + 1)}><RefreshCw aria-hidden />Refresh</Button></PageActions>
      <Section name={MCP.copy.title} title={MCP.copy.title} bare
        more={<>From your Claude Code settings, as the open chat sees them. Add or remove them with <code className="type-code">claude mcp</code> or a project&apos;s <code className="type-code">.mcp.json</code>.</>}>
        {/* a Gemini or Antigravity chat has no MCP list here: the host picks the most recent running Claude chat instead */}
        <KitCard padded={false}><McpServers variant="rows" sessionId={kind === 'claude' ? sessionId : null} reload={reload} /></KitCard>
        {/* ticket 1183 r2: the per-project list sits under the card, not inside the empty message's card */}
        <KitCard padded={false}><ConnectionsOverview reload={reload} /></KitCard>
      </Section>
      <JiraCard />
      <CliBridge />
      <PastChatsToolsCard />
    </Sections>
  );
}
