/**
 * Ticket 1986: the usage and the agents of a chat in its terminal, within a minute. The chat's folder is watched (no polling: nothing written, nothing
 * done) and, a few seconds after its conversation or a helper of it is written, those files are read from where they were left.
 */
import { watch, type FSWatcher } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';

interface Watched { chatId: string; watcher: FSWatcher; folder: string; sessionId: () => string | undefined; timer?: ReturnType<typeof setTimeout> | undefined; reading?: boolean; again?: boolean }

export class TerminalUsage {
  private readonly chats = new Map<string, Watched | null>();

  constructor(private readonly read: (folder: string, sessionId: string, chatId: string) => Promise<void>, private readonly log: (msg: string, err?: unknown) => void, private readonly afterMs: number = USAGE_LEDGER_STORE.work.terminalAfterMs) {}

  watched(chatId: string): boolean { return this.chats.has(chatId); }

  /** A folder that is not there yet is tried again at the next ask. */
  async watch(chatId: string, folder: () => Promise<string>, sessionId: () => string | undefined): Promise<void> {
    if (this.chats.has(chatId)) return;
    this.chats.set(chatId, null);
    try {
      const real = await realpath(await folder());
      if (this.chats.get(chatId) !== null) return; // unwatched meanwhile
      const chat: Watched = { chatId, folder: real, sessionId, watcher: watch(real, { recursive: true, persistent: false }, (_event, name) => {
        const id = chat.sessionId();
        if (id && (name === null || name.startsWith(id))) this.later(chat);
      }) };
      chat.watcher.on('error', (err) => { this.log('usage watch failed', err); this.unwatch(chatId); });
      this.chats.set(chatId, chat);
      this.later(chat); // what was written before the watch began
    } catch { if (this.chats.get(chatId) === null) this.chats.delete(chatId); }
  }

  /** The chat left its terminal: one last read. */
  unwatch(chatId: string): void {
    const chat = this.chats.get(chatId);
    this.chats.delete(chatId);
    if (!chat) return;
    chat.watcher.close();
    if (chat.timer) clearTimeout(chat.timer);
    this.now(chat);
  }

  close(): void {
    for (const chat of this.chats.values()) { chat?.watcher.close(); if (chat?.timer) clearTimeout(chat.timer); }
    this.chats.clear();
  }

  private later(chat: Watched): void {
    if (chat.timer) return;
    chat.timer = setTimeout(() => { chat.timer = undefined; this.now(chat); }, this.afterMs);
    chat.timer.unref?.();
  }

  private now(chat: Watched): void {
    const id = chat.sessionId();
    if (!id) return;
    if (chat.reading) { chat.again = true; return; } // one read of a chat at a time; what was written meanwhile is read after it
    chat.reading = true;
    void this.read(chat.folder, id, chat.chatId)
      .catch((err: unknown) => this.log('usage of a terminal chat could not be read', err))
      .finally(() => { chat.reading = false; if (chat.again) { chat.again = false; this.now(chat); } });
  }
}
