import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DATA_PERMISSIONS, QUIET_FILE_CLIS, QUIET_FILES, TRUST, type QuietFileChoice, type QuietFileCli } from '@idx/protocol/config';
import type { OtherFileAsk, OtherFileChange } from '@idx/protocol/schemas';
import {
  applyClaudeTrust, applyGeminiTrust, claudeStatePath, geminiTrustPath, planClaudeTrust, planGeminiTrust, revertClaudeTrust,
  revertGeminiTrust, trustMarks, type PriorValue, type TrustOutcome, type TrustPlan, type TrustRuntime,
} from './trust-files.js';

/**
 * IDX-623 Quiet files. IDX never edits another program's own file on its own. For each CLI and project it first shows the exact
 * change (`ask`), and only on the user's answer (`decide`: once / always / never) backs the file up into IDX's data folder,
 * changes the one key, and lists the change (Settings > Files IDX changed) with an Undo that puts back what was there.
 * The ledger, the per-project answers and every backup live in `<data>/files-changed/`; nothing is written anywhere else
 * except the one key the user allowed.
 *
 * Undo reverses only the key IDX set, not the whole file: Claude Code rewrites ~/.claude.json all the time, so restoring the
 * whole backup would erase its later changes. The full pre-edit copy stays in IDX's folder as the safety net.
 */

interface Stored extends OtherFileChange {
  /** trust: each key and what it held before (earlier entries: every key was unset, as far as IDX can tell). */
  prior?: Record<string, PriorValue> | undefined;
  createdFile?: boolean | undefined;
}
interface Ledger {
  version: 1;
  /** The one-time look for changes an earlier IDX made without asking (done on first use of this version). */
  earlierScanned: boolean;
  decisions: Record<string, Partial<Record<QuietFileCli, 'always' | 'never'>>>;
  entries: Stored[];
}

export interface QuietFilesDeps {
  dataDir: string;
  projects: { get(id: string): { id: string; name: string; path: string }; list(): Array<{ id: string; name: string; path: string }> };
  runtime?: TrustRuntime | undefined;
  now?: (() => number) | undefined;
  log?: ((message: string) => void) | undefined;
}

const PLAN: Record<QuietFileCli, (folder: string, rt: TrustRuntime) => TrustPlan | 'skipped' | 'already' | 'error'> = {
  claude: (f, rt) => planClaudeTrust(f, rt), gemini: (f, rt) => planGeminiTrust(f, rt),
};
const APPLY: Record<QuietFileCli, (plan: TrustPlan, backupTo: string) => boolean> = { claude: applyClaudeTrust, gemini: applyGeminiTrust };
const FILE: Record<QuietFileCli, (rt: TrustRuntime) => string> = { claude: (rt) => claudeStatePath(rt), gemini: (rt) => geminiTrustPath(rt) };

export class QuietFiles {
  readonly dir: string;
  readonly #rt: TrustRuntime;
  readonly #now: () => number;
  #ledger: Ledger | null = null;

  constructor(private readonly d: QuietFilesDeps) {
    this.dir = join(d.dataDir, QUIET_FILES.dir);
    this.#rt = d.runtime ?? {};
    this.#now = d.now ?? Date.now;
  }

  /** What IDX would change for this project, nothing written. An "Always" answer is honoured here (re-applied when missing). */
  ask(projectId: string): OtherFileAsk[] {
    this.#scanEarlier();
    const project = this.d.projects.get(projectId);
    const asks: OtherFileAsk[] = [];
    for (const cli of QUIET_FILE_CLIS) {
      const answer = this.#load().decisions[projectId]?.[cli];
      if (answer === 'never') continue;
      const plan = PLAN[cli](project.path, this.#rt);
      if (typeof plan === 'string') continue;
      if (answer === 'always') { this.#apply(project, cli, plan, 'always'); continue; }
      asks.push({ projectId, cli, file: plan.file, before: plan.before, after: plan.after });
    }
    return asks;
  }

  /** The user's answer to one ask. */
  decide(projectId: string, cli: QuietFileCli, choice: QuietFileChoice): TrustOutcome {
    this.#scanEarlier(); // before IDX's own first change, or that change would read as an earlier one
    const project = this.d.projects.get(projectId);
    const ledger = this.#load();
    if (choice === 'never' || choice === 'always') {
      ledger.decisions[projectId] = { ...ledger.decisions[projectId], [cli]: choice };
      this.#save();
    }
    if (choice === 'never') return 'skipped';
    const plan = PLAN[cli](project.path, this.#rt);
    if (typeof plan === 'string') return plan;
    return this.#apply(project, cli, plan, choice);
  }

  list(): OtherFileChange[] {
    this.#scanEarlier();
    return this.#load().entries.slice().sort((a, b) => b.at - a.at).map(publicOf);
  }

  /** Puts back what was there before the change. Throws when the file cannot be read (then nothing was changed). */
  undo(id: string): OtherFileChange[] {
    this.#scanEarlier();
    const ledger = this.#load();
    const e = ledger.entries.find((x) => x.id === id);
    if (!e) throw new Error('No such change');
    if (e.undoneAt !== null) return this.list();
    if (e.kind === 'old-backup') {
      if (existsSync(e.file)) {
        const dest = this.#backupPath(`earlier-${basename(e.file)}`);
        mkdirSync(dirname(dest), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
        try { renameSync(e.file, dest); } catch { copyFileSync(e.file, dest); unlinkSync(e.file); }
        e.backup = dest;
      }
    } else {
      const backup = this.#backupPath(`undo-${basename(e.file)}`);
      const prior = e.prior ?? {};
      if (e.cli === 'claude') revertClaudeTrust(e.file, prior, backup);
      else revertGeminiTrust(e.file, prior, backup, e.createdFile === true);
      // Undo also forgets "Always" for this project and CLI, or the next ask would put it straight back.
      const dec = e.projectId ? ledger.decisions[e.projectId] : undefined;
      if (dec?.[e.cli] === 'always') delete dec[e.cli];
    }
    e.undoneAt = this.#now();
    this.#save();
    this.d.log?.(`files: undid ${e.kind} ${e.cli} ${e.file}`);
    return this.list();
  }

  #apply(project: { id: string; name: string }, cli: QuietFileCli, plan: TrustPlan, choice: 'once' | 'always'): TrustOutcome {
    const backup = this.#backupPath(basename(plan.file));
    try {
      if (!APPLY[cli](plan, backup)) return 'already';
    } catch (err) {
      this.d.log?.(`files: could not change ${plan.file}: ${(err as Error).message}`);
      return 'error';
    }
    this.#record({
      id: newId(), at: this.#now(), cli, kind: 'trust', projectId: project.id, projectName: project.name, file: plan.file,
      backup: existsSync(backup) ? backup : null, source: 'idx', choice, undoneAt: null, prior: plan.prior, createdFile: plan.createsFile,
    });
    this.d.log?.(`files: ${cli} trust for ${project.name} (${choice}) in ${plan.file}`);
    return 'trusted';
  }

  /**
   * First use of this version: list what an earlier IDX may have written without asking (it did not keep a record). Read only:
   * nothing is changed; each line gets an Undo. Evidence: a trust mark on an IDX project's folder, and the `.idx-backup` copy
   * the earlier version left beside the file.
   */
  scanEarlier(): void { this.#scanEarlier(); }

  #scanEarlier(): void {
    const ledger = this.#load();
    if (ledger.earlierScanned) return;
    const at = this.#now();
    for (const cli of QUIET_FILE_CLIS) {
      const old = FILE[cli](this.#rt) + TRUST.backupSuffix;
      if (existsSync(old)) {
        ledger.entries.push({ id: newId(), at, cli, kind: 'old-backup', projectId: null, projectName: null, file: old, backup: null, source: 'earlier', choice: null, undoneAt: null });
      }
    }
    let projects: Array<{ id: string; name: string; path: string }> = [];
    try { projects = this.d.projects.list(); } catch { /* no projects yet */ }
    for (const p of projects) {
      const marks = trustMarks(p.path, this.#rt);
      for (const cli of QUIET_FILE_CLIS) {
        if (marks[cli].length === 0) continue;
        const prior = Object.fromEntries(marks[cli].map((k) => [k, { absent: true } as PriorValue]));
        ledger.entries.push({ id: newId(), at, cli, kind: 'trust', projectId: p.id, projectName: p.name, file: FILE[cli](this.#rt), backup: null, source: 'earlier', choice: null, undoneAt: null, prior });
      }
    }
    ledger.earlierScanned = true;
    this.#save();
  }

  #record(e: Stored): void {
    const ledger = this.#load();
    ledger.entries.push(e);
    if (ledger.entries.length > QUIET_FILES.maxEntries) ledger.entries.splice(0, ledger.entries.length - QUIET_FILES.maxEntries);
    this.#save();
  }

  #backupPath(name: string): string {
    return join(this.dir, QUIET_FILES.backupsDir, `${this.#now()}-${randomBytes(3).toString('hex')}-${name}`);
  }

  #load(): Ledger {
    if (this.#ledger) return this.#ledger;
    const fresh: Ledger = { version: 1, earlierScanned: false, decisions: {}, entries: [] };
    try {
      const j = JSON.parse(readFileSync(join(this.dir, QUIET_FILES.ledgerFile), 'utf8')) as Partial<Ledger>;
      this.#ledger = {
        version: 1, earlierScanned: j.earlierScanned === true,
        decisions: typeof j.decisions === 'object' && j.decisions !== null ? j.decisions : {},
        entries: Array.isArray(j.entries) ? j.entries : [],
      };
    } catch { this.#ledger = fresh; }
    return this.#ledger;
  }

  #save(): void {
    mkdirSync(this.dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const file = join(this.dir, QUIET_FILES.ledgerFile);
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(this.#ledger, null, 2)}\n`, { mode: DATA_PERMISSIONS.fileMode });
    renameSync(tmp, file);
  }
}

const newId = (): string => randomBytes(8).toString('hex');
const publicOf = (e: Stored): OtherFileChange => ({
  id: e.id, at: e.at, cli: e.cli, kind: e.kind, projectId: e.projectId, projectName: e.projectName, file: e.file, backup: e.backup,
  source: e.source, choice: e.choice, undoneAt: e.undoneAt,
});
