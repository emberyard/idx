import { File, Paths } from 'expo-file-system';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';

export type TabId = (typeof PHONE_V2.tabs)[number]['id'];

/** Ticket 1942: the app opens on the root page used last (never on a chat). Kept in the app's documents; nothing saved yet, or Settings from an older build = Chats. */
const file = (): File => new File(Paths.document, 'idx-last-tab');

export function lastTab(): TabId {
  try {
    const f = file();
    const saved = f.exists ? f.textSync() : '';
    return PHONE_V2.tabs.find((t) => t.id === saved)?.id ?? PHONE_V2.tabs[0].id;
  } catch {
    return PHONE_V2.tabs[0].id;
  }
}

export function keepTab(tab: TabId): void {
  try { void Promise.resolve(file().write(tab)).catch(() => undefined); } catch { /* no disk: the next start opens the first page */ }
}
