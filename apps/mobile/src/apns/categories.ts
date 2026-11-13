/**
 * IDX-1185 §5.7. Lock-screen actions for an approval.
 * Deny needs a device unlock and runs in the background. Review opens the app on the card.
 * There is no Allow on the lock screen: Face ID cannot run from an extension.
 */
export const IDX_APPROVAL_CATEGORY = 'IDX_APPROVAL';

export const GENERIC_ALERT = { title: 'IDX', body: 'A chat needs you' } as const;

export interface NotificationAction {
  id: 'deny' | 'review';
  title: string;
  options: readonly ('destructive' | 'authenticationRequired' | 'foreground')[];
}

export const IDX_APPROVAL_ACTIONS: readonly NotificationAction[] = [
  { id: 'deny', title: 'Deny', options: ['destructive', 'authenticationRequired'] },
  { id: 'review', title: 'Review', options: ['foreground'] },
];

export function categoryHasAllow(actions: readonly { id: string }[]): boolean {
  return actions.some((a) => a.id === 'allow');
}
