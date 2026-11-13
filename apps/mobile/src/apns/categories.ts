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

export function categoryHasAllow(actions: readonly { id?: string; identifier?: string }[]): boolean {
  return actions.some((a) => a.id === 'allow' || a.identifier === 'allow');
}

/** Expo `NotificationAction`. Deny stays in the background and asks for a device unlock. Review opens the app. There is no Allow. */
export interface ExpoApprovalAction {
  identifier: 'deny' | 'review';
  buttonTitle: string;
  options: { isDestructive: boolean; isAuthenticationRequired: boolean; opensAppToForeground: boolean };
}

export function expoApprovalActions(): ExpoApprovalAction[] {
  return [
    { identifier: 'deny', buttonTitle: 'Deny', options: { isDestructive: true, isAuthenticationRequired: true, opensAppToForeground: false } },
    { identifier: 'review', buttonTitle: 'Review', options: { isDestructive: false, isAuthenticationRequired: false, opensAppToForeground: true } },
  ];
}

/** Registers `IDX_APPROVAL` with `Notifications.setNotificationCategoryAsync` (Expo SDK 58). */
export async function registerApprovalCategory(api: {
  setNotificationCategoryAsync: (identifier: string, actions: ExpoApprovalAction[]) => Promise<unknown>;
}): Promise<void> {
  await api.setNotificationCategoryAsync(IDX_APPROVAL_CATEGORY, expoApprovalActions());
}
