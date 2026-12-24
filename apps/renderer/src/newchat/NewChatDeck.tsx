import { PermissionsOffer, usePermissionsOffer } from '../settings/Permissions';

/**
 * ticket 1953: New chat is a heading, the box and the place line. Under them stands only a first-run question from the app itself
 * (macOS permissions), never floating over the page.
 */
export function NewChatDeck() {
  const offer = usePermissionsOffer();
  if (!offer.show) return null;
  return <div data-new-chat-deck className="mx-auto w-full max-w-(--home-board-max) px-(--home-board-gutter) pt-8"><PermissionsOffer offer={offer} /></div>;
}
