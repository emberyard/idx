import { UpdateButton } from './UpdateButton';

/** Ticket 1113: the footer icon row's slot for the round update button (it renders nothing while nothing is ready). The row owns the layout; this adds none. */
export function FooterUpdateSlot() {
  return <UpdateButton />;
}
