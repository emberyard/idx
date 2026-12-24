import { KEEP_AWAKE } from '#config';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';

/**
 * ticket 699: while the app keeps the Mac awake for running chats or background jobs, the header's more menu says so (ticket 1160: it was a
 * coffee icon in the bar). Main decides and holds the blocker; this only reports what it says. Null when not holding. The setting is
 * Settings > General.
 */
export function useKeepAwake(): { chats: number; jobs: number; why: string } | null {
  const [note, setNote] = useState<{ holding: boolean; chats: number; jobs: number; waiting?: number | undefined } | null>(null);
  useEffect(() => preload().onKeepAwake(setNote), []);
  if (!note?.holding) return null;
  return { chats: note.chats, jobs: note.jobs, why: KEEP_AWAKE.copy.indicatorTitle(note.chats, note.jobs, note.waiting) };
}
