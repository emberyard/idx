import { PhoneSettings } from '../PhoneSettings';
import { UseAnywhere } from '../UseAnywhere';

/**
 * Phone (ticket 1165): Phone access (pairing merged in) · Paired phones · New chats · Advanced ▸ Tailscale setup. The per-phone alert rows still sit under
 * each paired phone (they move to Notifications with lane L1; their component is untouched).
 */
export function Phone() {
  return <><UseAnywhere /><PhoneSettings /></>;
}
