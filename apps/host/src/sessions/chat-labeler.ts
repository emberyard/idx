import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { CHAT_LABELS } from '@idx/protocol/config';
import type { ChatLabels, Message, Session } from '@idx/protocol/schemas';
import { deriveLabels, sameLabels, stripTicketPrefix } from './chat-labels.js';
import { gitGuardEnv } from '../git/safe-git.js';

export interface LabelerDeps {
  getSession(id: string): Session | undefined;
  /** The first `first` and the newest `last` messages of a chat, oldest first. */
  messages(id: string, first: number, last: number): Message[];
  /** The chat's folder, or undefined when its project is gone. */
  folder(projectId: string): string | undefined;
  /** Where this chat actually works, when that is a copy of the project (ticket 625). */
  workspace?(sessionId: string): string | undefined;
  /** Store the facts (and, for an automatic title, the new title) and tell every window. */
  save(id: string, patch: { labels?: ChatLabels | undefined; title?: string }): void;
  /** The branch checked out in `folder`; undefined when it is not a git folder or git failed. Overridable in tests. */
  branch?: ((folder: string) => Promise<string | undefined>) | undefined;
  log: (msg: string, err?: unknown) => void;
}

/** The branch of a git folder ("HEAD" detached counts as none). Never throws. */
export function gitBranch(folder: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      execFile('git', ['-C', folder, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: CHAT_LABELS.gitTimeoutMs, windowsHide: true, env: gitGuardEnv() }, (err, stdout) => {
        const b = err ? '' : String(stdout).trim();
        resolve(b && b !== 'HEAD' ? b : undefined);
      });
    } catch {
      resolve(undefined);
    }
  });
}

/** The folder as named and as the file system resolves it (a CLI reports resolved paths: /private/var for /var). */
function rootsOf(folder: string | undefined): string[] {
  if (!folder) return [];
  try { const real = realpathSync(folder); return real === folder ? [folder] : [folder, real]; } catch { return [folder]; }
}

/**
 * IDX-702 (C1): reads the rule-based labels of a chat after it changes (one read per burst) and keeps them on the chat.
 * Failure-safe: every path is caught and logged, nothing here runs on the send path, and a title is rewritten only when the person
 * did not set it (`titleSource` of `auto-local` or `cli`) and only to remove the "KEY · " prefix an older build added.
 */
export class ChatLabeler {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private readonly d: LabelerDeps) {}

  /** Read again after the chat has been quiet for `debounceMs`. Never throws. */
  schedule(id: string): void {
    try {
      if (this.timers.has(id)) return;
      const t = setTimeout(() => { this.timers.delete(id); void this.refresh(id); }, CHAT_LABELS.debounceMs);
      t.unref?.();
      this.timers.set(id, t);
    } catch (err) {
      this.d.log(`scheduling labels for ${id} failed`, err);
    }
  }

  /** The title without an old "KEY · " prefix when the app (not the person) wrote it and it has one; otherwise undefined. */
  private cleanTitle(s: Session): string | undefined {
    if (s.titleSource !== 'auto-local' && s.titleSource !== 'cli') return undefined;
    const next = stripTicketPrefix(s.title);
    return next !== s.title && next !== '' ? next : undefined;
  }

  /** Once at start: take the old prefix off every automatic title that still has one. Idempotent; never throws. */
  cleanTitles(sessions: readonly Session[]): void {
    for (const s of sessions) {
      try {
        const title = this.cleanTitle(s);
        if (title !== undefined) this.d.save(s.id, { title });
      } catch (err) {
        this.d.log(`cleaning the title of ${s.id} failed`, err);
      }
    }
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Read now. Resolves when done; never rejects. */
  async refresh(id: string): Promise<void> {
    try {
      const session = this.d.getSession(id);
      if (!session || session.kind === 'shell') return;
      const folder = this.d.folder(session.projectId);
      let branch: string | undefined;
      if (folder) {
        try { branch = await (this.d.branch ?? gitBranch)(folder); } catch { branch = undefined; }
      }
      // The chat may have been renamed or removed while git ran: decide on its state now.
      const now = this.d.getSession(id);
      if (!now) return;
      const workspace = this.d.workspace?.(id);
      const root = [...new Set([...rootsOf(workspace), ...rootsOf(folder)])];
      const labels = deriveLabels({
        typedTitle: now.titleSource === 'user' ? now.title : undefined, kind: now.kind, model: now.model, branch, root,
        messages: this.d.messages(id, CHAT_LABELS.firstAsks * 2, CHAT_LABELS.scanMessages),
      });
      const patch: { labels?: ChatLabels | undefined; title?: string } = {};
      if (!sameLabels(now.labels, labels)) patch.labels = labels;
      const clean = this.cleanTitle(now);
      if (clean !== undefined) patch.title = clean;
      if (patch.labels !== undefined || patch.title !== undefined) this.d.save(id, patch);
    } catch (err) {
      this.d.log(`reading labels for ${id} failed`, err);
    }
  }
}
