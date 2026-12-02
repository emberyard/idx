import { SIDEBAR_SWITCH, RENDERER } from '#config';
import { hintSwitch } from '../keys/hints';
import { useNow } from '../lib/useNow';
import { useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { projectLabel, isQuickChat, selectActiveSessionId } from '../store/selectors';
import { ALL_CHATS } from '#config';
import { SectionHead } from './marks';
import { SessionRow } from './SessionRow';

/**
 * ticket 1563: Needs you stays at the top of the sidebar on both sides of the Chats | Projects switch. It lists the chats that wait on the person, from the
 * one Needs you source (`useNeedsYouList`, never a status), oldest wait first; the chat also keeps its own row in its list, where it wears the same mark and is
 * the current one (this row never reads as current, so the open chat is current once).
 * Nothing here when nothing waits.
 */
export function NeedsYouSection() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const list = useNeedsYouList();
  const projects = useIdx((s) => s.projects);
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  if (list.length === 0) return null;
  return (
    <section aria-label="Needs you" data-sidebar-section="needs-you" data-testid="needs-you-section" data-count={list.length} className="flex flex-col">
      <SectionHead label={SIDEBAR_SWITCH.needsYou(list.length)} testId="needs-you" />
      <div className="flex flex-col">
        {list.map((e) => {
          const p = projects[e.projectId];
          return <SessionRow key={e.sessionId} session={e.session} now={now} active={false}
            place={p ? (isQuickChat(p) ? ALL_CHATS.copy.noProject : projectLabel(p)) : undefined}
            onSelect={() => { if (openId !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); }} />;
        })}
      </div>
    </section>
  );
}
