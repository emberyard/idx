import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DATA_PERMISSIONS, INTEL_POINTERS, QUIET_FILE_CLIS, QUIET_FILES, TRUST, type QuietFileChoice, type QuietFileCli } from '@idx/protocol/config';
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

/** IDX-703: the decisions key and the entry kind for the `@AGENTS.md` line in a project's CLAUDE.md. */
const IMPORT_KEY = 'claude-md-import';
const IMPORT_LINE = QUIET_FILES.copy.importLine;
/** A line that already imports AGENTS.md (`@AGENTS.md`, `@./AGENTS.md`), alone on its line. */
const HAS_IMPORT = /^[ \t]*@(?:\.\/)?AGENTS\.md[ \t]*$/m;

interface Stored extends OtherFileChange {
  /** trust: each key and what it held before (earlier entries: every key was unset, as far as IDX can tell). */
  prior?: Record<string, PriorValue> | undefined;
  createdFile?: boolean | undefined;
  /** IDX-851: done without a question; Undo then also stops it from being done again. */
  quiet?: boolean | undefined;
}
interface Ledger {
  version: 1;
  /** The one-time look for changes an earlier IDX made without asking (done on first use of this version). */
  earlierScanned: boolean;
  decisions: Record<string, Partial<Record<QuietFileCli | typeof IMPORT_KEY, 'always' | 'never'>>>;
  entries: Stored[];
}

export interface QuietFilesDeps {
  dataDir: string;
  projects: { get(id: string): { id: string; name: string; path: string }; list(): Array<{ id: string; name: string; path: string }> };
  runtime?: TrustRuntime | undefined;
  /** IDX-703: true when shared context pointers were written into this project's AGENTS.md (then the CLAUDE.md import is offered). */
  sharing?: ((projectId: string) => boolean) | undefined;
  now?: (() => number) | undefined;
  log?: ((message: string) => void) | undefined;
  /** IDX-851: true = ask before a trust change (setting `quietFilesAskFirst`); false/absent = do it quietly with the backup and a list entry. */
  askFirst?: (() => boolean) | undefined;
}

const PLAN: Record<QuietFileCli, (folder: string, rt: TrustRuntime) => TrustPlan | 'skipped' | 'already' | 'error'> = {
  claude: (f, rt) => planClaudeTrust(f, rt), gemini: (f, rt) => planGeminiTrust(f, rt),
};
const APPLY: Record<QuietFileCli, (plan: TrustPlan, backupTo: string) => boolean> = { claude: applyClaudeTrust, gemini: applyGeminiTrust };
const FILE: Record<QuietFileCli, (rt: TrustRuntime) => string> = { claude: (rt) => claudeStatePath(rt), gemini: (rt) => geminiTrustPath(rt) };

/** IDX-736: a change of another kind (shared instructions) puts back its own way; given the entry and a place for a backup. */
export type Undoer = (e: OtherFileChange & { createdFile?: boolean | undefined }, backupPath: (name: string) => string) => void;

export class QuietFiles {
  readonly dir: string;
  readonly #undoers = new Map<string, Undoer>();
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
      // IDX-851: a folder the person added themselves: do it quietly (backup first, listed with Undo) unless he asked to be asked first.
      if (answer === undefined && !(this.d.askFirst?.() ?? QUIET_FILES.askFirstDefault)) { this.#apply(project, cli, plan, 'always', true); continue; }
      asks.push({ projectId, cli, file: plan.file, before: plan.before, after: plan.after });
    }
    const imp = this.#importAsk(project);
    if (imp && this.#load().decisions[projectId]?.[IMPORT_KEY] !== 'never') asks.push(imp);
    return asks;
  }

  /** IDX-703: the one-line change to CLAUDE.md, or null when it is not needed or not safe (no link, no folder, not too big). */
  #importAsk(project: { id: string; path: string }): OtherFileAsk | null {
    if (!(this.d.sharing?.(project.id) ?? false)) return null;
    const agents = join(project.path, INTEL_POINTERS.file);
    const file = join(project.path, QUIET_FILES.copy.importFile);
    try {
      if (!lstatSync(agents).isFile()) return null;
      const l = lstatSync(file);
      if (!l.isFile() || l.size > INTEL_POINTERS.maxExistingBytes) return null;
      if (HAS_IMPORT.test(readFileSync(file, 'utf8'))) return null;
    } catch { return null; }
    return { projectId: project.id, cli: 'claude', kind: IMPORT_KEY, file, before: [], after: [IMPORT_LINE] };
  }

  /** The user's answer to one ask. */
  decide(projectId: string, cli: QuietFileCli, choice: QuietFileChoice, kind: 'trust' | typeof IMPORT_KEY = 'trust'): TrustOutcome {
    this.#scanEarlier(); // before IDX's own first change, or that change would read as an earlier one
    const project = this.d.projects.get(projectId);
    const ledger = this.#load();
    if (kind === IMPORT_KEY) return this.#decideImport(project, choice);
    if (choice === 'never' || choice === 'always') {
      ledger.decisions[projectId] = { ...ledger.decisions[projectId], [cli]: choice };
      this.#save();
    }
    if (choice === 'never') return 'skipped';
    const plan = PLAN[cli](project.path, this.#rt);
    if (typeof plan === 'string') return plan;
    return this.#apply(project, cli, plan, choice);
  }

  /** IDX-703: never asks twice (no "Always" for a file edit: it is added once, or not at all). */
  #decideImport(project: { id: string; name: string; path: string }, choice: QuietFileChoice): TrustOutcome {
    if (choice === 'never') {
      this.#load().decisions[project.id] = { ...this.#load().decisions[project.id], [IMPORT_KEY]: 'never' };
      this.#save();
      return 'skipped';
    }
    const ask = this.#importAsk(project);
    if (!ask) return 'already';
    const file = ask.file;
    const backup = this.#backupPath(basename(file));
    try {
      const old = readFileSync(file, 'utf8');
      mkdirSync(dirname(backup), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      writeFileSync(backup, old, { mode: DATA_PERMISSIONS.fileMode });
      this.#rewrite(file, `${IMPORT_LINE}\n${old}`);
    } catch (err) {
      this.d.log?.(`files: could not change ${file}: ${(err as Error).message}`);
      return 'error';
    }
    this.#record({ id: newId(), at: this.#now(), cli: 'claude', kind: IMPORT_KEY, projectId: project.id, projectName: project.name, file, backup, source: 'idx', choice: 'once', undoneAt: null });
    this.d.log?.(`files: ${IMPORT_LINE} added to ${file}`);
    return 'trusted';
  }

  /** Same-folder temp file then rename, keeping the file's permission bits. */
  #rewrite(file: string, text: string): void {
    const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${this.#now()}.tmp`);
    writeFileSync(tmp, text, { flag: 'wx', mode: statSync(file).mode & INTEL_POINTERS.permBits });
    renameSync(tmp, file);
  }

  /** IDX-736: how entries of `kind` are put back. */
  registerUndo(kind: string, fn: Undoer): void { this.#undoers.set(kind, fn); }

  /** IDX-736: copies a file into IDX's backups and returns the copy's path (null when there is nothing to copy). */
  backupOf(file: string): string | null {
    if (!existsSync(file)) return null;
    const dest = this.#backupPath(basename(file));
    mkdirSync(dirname(dest), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    copyFileSync(file, dest);
    return dest;
  }

  /** IDX-736: lists a change another part of IDX made (with the user's OK), so Settings > Files IDX changed shows it and can Undo it. */
  add(e: Omit<OtherFileChange, 'id' | 'at' | 'undoneAt' | 'source'> & { createdFile?: boolean | undefined }): OtherFileChange {
    this.#scanEarlier();
    const stored: Stored = { ...e, id: newId(), at: this.#now(), source: 'idx', undoneAt: null };
    this.#record(stored);
    return publicOf(stored);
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
    const custom = this.#undoers.get(e.kind);
    if (custom) {
      custom(e, (name) => this.#backupPath(`undo-${name}`));
    } else if (e.kind === 'old-backup') {
      if (existsSync(e.file)) {
        const dest = this.#backupPath(`earlier-${basename(e.file)}`);
        mkdirSync(dirname(dest), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
        try { renameSync(e.file, dest); } catch { copyFileSync(e.file, dest); unlinkSync(e.file); }
        e.backup = dest;
      }
    } else if (e.kind === IMPORT_KEY) {
      if (existsSync(e.file)) {
        const text = readFileSync(e.file, 'utf8');
        const lines = text.split('\n');
        const at = lines.findIndex((l) => l === IMPORT_LINE);
        if (at >= 0) {
          const backup = this.#backupPath(`undo-${basename(e.file)}`);
          mkdirSync(dirname(backup), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
          writeFileSync(backup, text, { mode: DATA_PERMISSIONS.fileMode });
          lines.splice(at, 1);
          this.#rewrite(e.file, lines.join('\n'));
        }
      }
      // Undo also forgets nothing else: "Don't" stays, and a new question is asked again only if the line is missing.
    } else if (e.cli !== 'codex') {
      const backup = this.#backupPath(`undo-${basename(e.file)}`);
      const prior = e.prior ?? {};
      if (e.cli === 'claude') revertClaudeTrust(e.file, prior, backup);
      else revertGeminiTrust(e.file, prior, backup, e.createdFile === true);
      // Undo also forgets "Always" for this project and CLI, or the next ask would put it straight back.
      const dec = e.projectId ? ledger.decisions[e.projectId] : undefined;
      if (e.cli !== 'cursor' && dec?.[e.cli] === 'always') delete dec[e.cli];
      // IDX-851: a quiet change that was undone is not done again behind his back: the answer for this project and CLI becomes "Don't".
      if (e.quiet === true && e.projectId && e.cli !== 'cursor') ledger.decisions[e.projectId] = { ...ledger.decisions[e.projectId], [e.cli]: 'never' };
    }
    e.undoneAt = this.#now();
    this.#save();
    this.d.log?.(`files: undid ${e.kind} ${e.cli} ${e.file}`);
    return this.list();
  }

  #apply(project: { id: string; name: string }, cli: QuietFileCli, plan: TrustPlan, choice: 'once' | 'always', quiet = false): TrustOutcome {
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
      ...(quiet ? { quiet: true } : {}),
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
