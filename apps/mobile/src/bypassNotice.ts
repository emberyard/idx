import { useEffect, useState } from 'react';
import * as SecureStore from 'expo-secure-store';

/**
 * The desktop stores `bypassNoticeDismissed` in local prefs. This phone does the same job in the Keychain:
 * the first time a chat is in Bypass the sentence shows once; Close and Don't show again both store the dismissal.
 */
const KEY = 'idx.bypassNoticeDismissed';
let off = false;
const subs = new Set<() => void>();

export function bypassNoticeDismissed(): boolean {
  return off;
}

/** Remembered for later launches. Both the close and "Don't show again" call this, as on the desktop. */
export function dismissBypassNotice(): void {
  if (off) return;
  off = true;
  for (const fn of subs) fn();
  void SecureStore.setItemAsync(KEY, '1').catch(() => undefined);
}

export async function loadBypassNotice(): Promise<void> {
  try {
    if ((await SecureStore.getItemAsync(KEY)) === '1') dismissBypassNotice();
  } catch { /* show the sentence again this launch */ }
}

export function useBypassNoticeDismissed(): boolean {
  const [v, setV] = useState(off);
  useEffect(() => {
    const fn = () => setV(bypassNoticeDismissed());
    subs.add(fn);
    setV(bypassNoticeDismissed());
    return () => { subs.delete(fn); };
  }, []);
  return v;
}
