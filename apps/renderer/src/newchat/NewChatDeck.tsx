import { PermissionsOffer, usePermissionsOffer } from '../settings/Permissions';
import { useIdx } from '../store/context';
import { isListedProject } from '../store/selectors';
import { AgentReadiness } from './AgentReadiness';
import { MoreRoom } from './MoreRoom';

/**
 * Under the box and its place line: on a first run, which agents are ready; after that, another account with more room while this one runs low. A first-run
 * question from the app itself (macOS permissions) stands under it, never floating over the page.
 */
export function NewChatDeck() {
  const offer = usePermissionsOffer();
  // Nothing made yet: no project and no chat.
  const firstRun = useIdx((s) => !Object.values(s.projects).some((p) => isListedProject(p)) && Object.keys(s.sessions).length === 0);
  return (
    <>
      {firstRun ? <AgentReadiness /> : <MoreRoom />}
      {offer.show ? <div data-new-chat-deck className="mx-auto w-full max-w-(--home-board-max) px-(--home-board-gutter) pt-8"><PermissionsOffer offer={offer} /></div> : null}
    </>
  );
}
