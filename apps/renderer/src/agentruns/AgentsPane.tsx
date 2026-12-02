import { AGENT_RUNS } from '#config';
import { Bot } from 'lucide-react';
import { WorkTab } from '../info/WorkTab';
import { GroupTabs } from '../panel/GroupSlot';
import { useChatSessionId } from '../store/chatScope';
import { EmptyState, Tabs } from '../ui';
import { useChatRoster } from './useRoster';

/**
 * ticket 1600: the Agents group is no second list. Every way to open "the Agents" opens the Work tab of Details (`openWork`); this view stays only for a
 * window that has no Details column (a layout saved with an Agents pane, a pop-out) and draws the SAME list component, `WorkTab`.
 */
export function AgentsPane({ projectId }: { projectId: string }) {
  const chat = useChatSessionId();
  const { counts } = useChatRoster(chat);
  if (!chat) return <EmptyState variant="page" icon={Bot} title={AGENT_RUNS.pane.emptyTitle} description={AGENT_RUNS.pane.emptyBody} />;
  return (
    <div data-testid="agents-pane" className="flex min-h-0 flex-1 flex-col">
      <GroupTabs>
        <Tabs label={AGENT_RUNS.name} variant="underline" value="all" onValueChange={() => undefined}
          items={[{ value: 'all', label: AGENT_RUNS.pane.all(counts.running), attrs: { 'data-agents-tab': 'all', 'data-agents-count': String(counts.running) } }]} />
      </GroupTabs>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4.5 pb-4 pt-3">
        <WorkTab sessionId={chat} projectId={projectId} />
      </div>
    </div>
  );
}
