import { MCP } from '#config';
import { LEAD } from '@idx/protocol/config-lead';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button } from '../ui';
import { CliBridge } from './CliBridge';
import { PlacedLabs } from './LabsSettings';
import { ConnectionsOverview } from './ConnectionsOverview';
import { JiraCard } from './JiraCard';
import { McpServers } from './McpServers';
import { PageActions } from './pages/headSlot';
import { PastChatsToolsCard } from './RecallToolsRow';
import { NumberRow, Section, Sections } from './row';
import { ToolboxCard } from './Toolbox';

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
      {/* ticket 1259 (pages): one group, one card: the running chat's servers, then a hairline, then what each project saved. */}
      <Section name={MCP.copy.title} title={MCP.copy.title} more={MCP.copy.howBody}>
        {/* a Gemini or Antigravity chat has no MCP list here: the host picks the most recent running Claude chat instead */}
        <div className="border-b border-border"><McpServers variant="rows" sessionId={kind === 'claude' ? sessionId : null} reload={reload} /></div>
        <ConnectionsOverview reload={reload} />
      </Section>
      <JiraCard />
      <CliBridge />
      <ToolboxCard />
      <Section name={LEAD.workersTitle} title={LEAD.workersTitle}>
        <NumberRow k="workersAtOnce" min={LEAD.capMin} max={LEAD.capMax} />
      </Section>
      <PlacedLabs home="connections" name="Project search" />
      <PastChatsToolsCard />
    </Sections>
  );
}
