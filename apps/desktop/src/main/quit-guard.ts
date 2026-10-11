import { QUIT_GUARD } from '@idx/protocol/config-desktop';

/**
 * IDX-41: decides whether ⌘Q may go ahead. Quitting stops the host, which ends every running turn, so when chats are
 * working the user is asked first (like Terminal with running processes). A host that does not answer in time, or
 * fails, never blocks quitting.
 */
export async function mayQuit(d: {
  working(): Promise<string[]>;
  ask(message: string, detail: string): Promise<boolean>;
  timeoutMs?: number;
  /** IDX-48: the same guard before "Restart to Update" explains a restart instead of a quit. */
  detail?: string;
}): Promise<boolean> {
  const timeout = new Promise<string[]>((resolve) => { setTimeout(() => resolve([]), d.timeoutMs ?? QUIT_GUARD.checkTimeoutMs); });
  const titles = await Promise.race([d.working().catch(() => [] as string[]), timeout]);
  if (titles.length === 0) return true;
  const listed = titles.slice(0, QUIT_GUARD.maxListed).map((t) => `• ${t}`);
  const more = titles.length - listed.length;
  const detail = [...listed, ...(more > 0 ? [`and ${more} more`] : []), '', d.detail ?? QUIT_GUARD.detail].join('\n');
  return d.ask(QUIT_GUARD.message(titles.length), detail);
}
