import { LEAD } from '@idx/protocol/config-lead';
import { APP_MEMORY, CHAT_INFO, CHAT_MEMORY, CLI_LOADED, DETAILS, HEALTH, keysFor } from '#config';
import { BookOpen, Ellipsis, History, Layers, Radio } from 'lucide-react';
import { useMemo, useState } from 'react';
import { detailsMemory, useChatDetails } from '../details/detailsMemory';
import { type ChatView, showMemoryView } from '../details/memoryShown';
import { agentItemsOf, useChatFacts } from '../details/useChatItems';
import { useLeadSwitch } from '../orchestration/LeadStrip';
import { useActions } from '../store/context';
import { useLab } from '../store/labs';
import { DropdownMenu, IconButton, type MenuEntry } from '../ui';
import { menuModel } from '../ui/menuModel';
import { useWorkEmpty } from './WorkTab';

/**
 * ticket 2049: the menu of "This chat" in Overview: what has no page of its own while there is nothing in it. The helpers switch stands here until the
 * chat has a helper (then it is in the Helpers tab's own menu); from then on Follow stands here, since Opened, which holds its button, is not there
 * while nothing is opened; the views about the chat open in Files, on the Opened view.
 */
export function ChatMenu({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const actions = useActions();
  const lead = useLeadSwitch(sessionId);
  const noHelpers = useWorkEmpty(sessionId) !== false;
  const memoryOn = useLab(CHAT_MEMORY.labId).allows({ projectId });
  const timelineOn = useLab(HEALTH.labId).allows({ projectId });
  const items = useChatFacts(sessionId);
  const hasAgents = useMemo(() => agentItemsOf(items).length > 0, [items]);
  const { follow } = useChatDetails(sessionId);
  const [open, setOpen] = useState(false);
  const show = (view: ChatView) => () => showMemoryView(() => actions.openPanel('details'), sessionId, view);
  const entries = (): MenuEntry[] => menuModel([
    ...(lead.visible && noHelpers ? [
      { kind: 'item', id: 'lead-switch', label: LEAD.switchLabel, checked: lead.on, tooltip: lead.cannot ?? LEAD.switchHelp, onSelect: () => lead.set(!lead.on) },
      { kind: 'separator', id: 'lead-sep' },
    ] satisfies MenuEntry[] : []),
    ...(hasAgents ? [
      { kind: 'item', id: 'follow', label: DETAILS.copy.follow, icon: Radio, checked: follow, tooltip: DETAILS.copy.followHint, keys: keysFor('details.follow'), onSelect: () => { detailsMemory.setFollow(sessionId, !follow); if (!follow) actions.openPanel('details'); } },
      { kind: 'separator', id: 'follow-sep' },
    ] satisfies MenuEntry[] : []),
    { kind: 'item', id: 'given', label: APP_MEMORY.copy.givenTitle, icon: BookOpen, onSelect: show('given') },
    { kind: 'item', id: 'loaded', label: CLI_LOADED.open, icon: Layers, onSelect: show('loaded') },
    ...(memoryOn ? [{ kind: 'item', id: 'memory', label: CHAT_MEMORY.copy.open, icon: BookOpen, onSelect: show('memory') } satisfies MenuEntry] : []),
    ...(timelineOn ? [{ kind: 'item', id: 'timeline', label: HEALTH.copy.timelineOpen, icon: History, onSelect: show('timeline') } satisfies MenuEntry] : []),
  ]);
  return (
    <DropdownMenu label={CHAT_INFO.overview.menu} align="end" entries={open ? entries() : []} open={open} onOpenChange={setOpen}
      trigger={(p) => <IconButton {...p} label={CHAT_INFO.overview.menu} size="sm" variant="quiet" data-info-chat-menu><Ellipsis /></IconButton>} />
  );
}
