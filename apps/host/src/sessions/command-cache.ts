import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { SlashCommand } from '@idx/protocol/schemas';

const CacheFile = z.object({ byProject: z.record(z.string(), z.array(SlashCommand)), last: z.array(SlashCommand) });
type Cache = z.infer<typeof CacheFile>;

/**
 * IDX-45: the `/` menu works before a session is live (Home, a new chat, a resting session). Commands depend on the
 * folder (project skills, `.claude/commands`), so the last list a live Claude session reported is kept per project,
 * plus the last list seen anywhere for a folder that never ran. Never seeded: empty means "never seen a list".
 */
export class CommandCache {
  #mem: Cache | null = null;
  constructor(private readonly file: string) {}

  #load(): Cache {
    if (this.#mem) return this.#mem;
    try { this.#mem = CacheFile.parse(JSON.parse(readFileSync(this.file, 'utf8'))); } catch { this.#mem = { byProject: {}, last: [] }; }
    return this.#mem;
  }

  read(projectId: string | undefined): SlashCommand[] {
    const c = this.#load();
    return (projectId ? c.byProject[projectId] : undefined) ?? c.last;
  }

  /** An empty list never replaces a good one (a driver that failed to answer is not news). */
  write(projectId: string, list: readonly SlashCommand[]): void {
    if (list.length === 0) return;
    const c = this.#load();
    // Asked for on every opening of the `/` menu: the file is several MB, so it is only rewritten when a list changed.
    const next = JSON.stringify(list);
    if (JSON.stringify(c.byProject[projectId]) === next && JSON.stringify(c.last) === next) return;
    this.#mem = { byProject: { ...c.byProject, [projectId]: [...list] }, last: [...list] };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.#mem));
      renameSync(tmp, this.file);
    } catch { /* the in-memory copy still serves this run */ }
  }
}
