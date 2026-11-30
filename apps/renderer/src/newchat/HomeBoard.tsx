import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { PermissionsOffer, usePermissionsOffer } from '../settings/Permissions';
import { RecentChats } from './RecentChats';

/**
 * Under the New chat box, ONE section: Recent (see RecentChats). With no chats at all there is nothing here (no empty-state sentence).
 * A first-run question from the app itself (macOS permissions) waits above the section, never floating over the page.
 */
export function HomeBoard() {
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const hasChats = useMemo(() => Object.values(sessions).some((x) => !x.archived && projects[x.projectId] && !projects[x.projectId]!.archived), [sessions, projects]);
  const offer = usePermissionsOffer();
  if (!hasChats && !offer.show) return null;
  return (
    <div data-home-board>
      {offer.show ? <div className="mx-auto w-full max-w-(--home-board-max) px-(--home-board-gutter) pt-8"><PermissionsOffer offer={offer} /></div> : null}
      <RecentChats />
    </div>
  );
}
