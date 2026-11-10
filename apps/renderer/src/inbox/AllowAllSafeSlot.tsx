/*
 * STUB until lane D (`approval/AllowAllSafe.tsx`: `AllowAllSafeButton`, `useAllowAllSafe`) is merged. The top strip reserves its place (right
 * edge, only when N is at least 1) and key A calls `open()`; here the button renders nothing and `open()` does nothing. Replaced by
 * `import { AllowAllSafeButton, useAllowAllSafe } from '../approval/AllowAllSafe'`.
 */
export function AllowAllSafeButton(): null {
  return null;
}
export function useAllowAllSafe(): { open(): void } {
  return { open: () => undefined };
}
