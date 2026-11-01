import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { SHARED_INSTRUCTIONS as S, type SharedCli, type SharedScope, type SharedTarget } from '@idx/protocol/config-shared-instructions';
import type { FilePlan } from '@idx/protocol/intel-render';
import type { SharedCliRow, SharedPreview, SharedScopeParams, SharedScopeView } from '@idx/protocol/schemas';
import {
  estimateInstructionTokens, importTarget, pickSource, planTarget, renderBlock, renderCursorRule, scanSecrets, secretKinds, sharedStatus, takeBack, targetFor,
} from '@idx/protocol/shared-instructions';
import { conflict, invalid } from '../errors.js';
import type { QuietFiles } from '../trust/quiet-files.js';

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface SharedInstructionsDeps {
  /** The person's home folder (the user scope's root); injected so tests never touch the real one. */
  home: string;
  projects: { get(id: string): { id: string; name: string; path: string } };
  quiet: Pick<QuietFiles, 'add' | 'backupOf' | 'list' | 'registerUndo'>;
  now?: (() => number) | undefined;
  log?: ((message: string) => void) | undefined;
}

interface Source { rel: string; abs: string; text: string | null; problem: string | null }
type Existing = { text: string | null; problem: string | null };

/**
 * IDX-736 Shared instructions. The person's own CLAUDE.md (user: ~/.claude/CLAUDE.md, project: its CLAUDE.md) is the source and is only
 * ever read. Each other CLI gets a pointer to it: a marked import block in its own file, or a rule file IDX created. Nothing is written
 * by `status` or `preview`; `apply` writes one CLI's file after a backup, lists the change (Files IDX changed) and can be undone. The
 * source is never copied; a source that looks like it holds a secret blocks Apply. Links are never written through.
 */
export class SharedInstructionsService {
  constructor(private readonly d: SharedInstructionsDeps) {
    d.quiet.registerUndo(S.kind, (e, backupPath) => this.undo(e, backupPath));
  }

  status(p: SharedScopeParams): SharedScopeView {
    const root = this.root(p);
    const source = this.source(root.dir, p.scope);
    const rows = S.clis.map((cli) => this.row(cli, p, root.dir, source));
    return {
      scope: p.scope, projectId: root.projectId,
      source: source && source.problem === null ? { path: source.abs, rel: source.rel, tokens: estimateInstructionTokens(source.text ?? '') } : null,
      problem: source?.problem ?? null,
      secrets: source?.text ? [...new Set(scanSecrets(source.text).map((f) => f.label))] : [],
      rows,
    };
  }

  preview(p: SharedScopeParams & { cli: SharedCli }): SharedPreview {
    const root = this.root(p);
    const r = this.resolve(p.cli, p.scope);
    const source = this.source(root.dir, p.scope);
    const file = this.fileOf(r.cli, p.scope, root.dir);
    if (!file || !r.target.file) throw invalid(`Nothing is written for ${S.cliName[p.cli]}`);
    const { plan } = this.plan(r.cli, p.scope, root.dir, source);
    const blocked = plan.action === 'blocked' || source === null || source.problem !== null || (source.text !== null && scanSecrets(source.text).length > 0);
    return {
      cli: p.cli, name: S.cliName[p.cli], scope: p.scope, projectId: root.projectId, file,
      action: blocked && plan.action !== 'blocked' ? 'blocked' : plan.action,
      ...(this.blockReason(source, plan) ? { reason: this.blockReason(source, plan)! } : {}),
      removed: plan.removed, added: plan.added, tokens: plan.action === 'unchanged' || plan.action === 'blocked' ? 0 : estimateInstructionTokens(plan.after), blocked,
    };
  }

  apply(p: SharedScopeParams & { cli: SharedCli }): SharedScopeView {
    const root = this.root(p);
    const r = this.resolve(p.cli, p.scope);
    const source = this.source(root.dir, p.scope);
    const file = this.fileOf(r.cli, p.scope, root.dir);
    if (!file || (r.target.how !== 'block' && r.target.how !== 'rule-file')) throw conflict(`Nothing to write for ${S.cliName[p.cli]}`);
    const { plan, existing } = this.plan(r.cli, p.scope, root.dir, source);
    const why = this.blockReason(source, plan);
    if (why) throw conflict(`Nothing written: ${why}`);
    if (plan.action !== 'unchanged') {
      const backup = this.d.quiet.backupOf(file);
      const created = existing.text === null;
      this.write(file, plan, created);
      this.d.quiet.add({
        cli: r.cli === 'cursor' ? 'cursor' : 'gemini', kind: S.kind, projectId: root.projectId, projectName: root.projectId === null ? null : root.name,
        file, backup, choice: 'once', createdFile: created,
      });
      this.d.log?.(`instructions: ${p.cli} ${p.scope} ${file} (${plan.action})`);
    }
    return this.status(p);
  }

  // ---- reading ----

  private root(p: SharedScopeParams): { dir: string; projectId: string | null; name: string } {
    if (p.scope === 'user') return { dir: this.d.home, projectId: null, name: 'You' };
    if (!p.projectId || !SAFE_ID.test(p.projectId)) throw invalid('Choose a project');
    const project = this.d.projects.get(p.projectId);
    return { dir: project.path, projectId: project.id, name: project.name };
  }

  /** `antigravity` shares the Gemini file; every other CLI is its own. */
  private resolve(cli: SharedCli, scope: SharedScope): { cli: SharedCli; target: SharedTarget } {
    const t = targetFor(cli, scope);
    if (t.how === 'shares' && t.with) return { cli: t.with, target: targetFor(t.with, scope) };
    return { cli, target: t };
  }

  private fileOf(cli: SharedCli, scope: SharedScope, dir: string): string | null {
    const f = targetFor(cli, scope).file;
    return f ? join(dir, f) : null;
  }

  private source(dir: string, scope: SharedScope): Source | null {
    const rel = pickSource(scope, (r) => statSync(join(dir, r), { throwIfNoEntry: false })?.isFile() === true);
    if (rel === null) return null;
    const abs = join(dir, rel);
    const st = statSync(abs);
    if (st.size > S.maxFileBytes) return { rel, abs, text: null, problem: `${rel} is larger than ${S.maxFileBytes} bytes` };
    try { return { rel, abs, text: readFileSync(abs, 'utf8'), problem: null }; } catch { return { rel, abs, text: null, problem: `${rel} cannot be read` }; }
  }

  /** The CLI's own file: absent, a regular file, or a problem (a link, a folder, too large). Never follows a link. */
  private existing(file: string): Existing {
    const l = lstatSync(file, { throwIfNoEntry: false });
    if (!l) return { text: null, problem: null };
    if (l.isSymbolicLink()) return { text: null, problem: `${file.split('/').pop()} is a link; the app does not write through links` };
    if (!l.isFile()) return { text: null, problem: `${file.split('/').pop()} is not a regular file` };
    if (l.size > S.maxFileBytes) return { text: null, problem: `${file.split('/').pop()} is larger than ${S.maxFileBytes} bytes` };
    return { text: readFileSync(file, 'utf8'), problem: null };
  }

  /** A parent folder that is a link or a plain file stops the write. */
  private parentProblem(file: string, stopAt: string): string | null {
    let dir = dirname(file);
    while (dir.length > stopAt.length && dir.startsWith(stopAt)) {
      const l = lstatSync(dir, { throwIfNoEntry: false });
      if (l && (l.isSymbolicLink() || !l.isDirectory())) return `${dir.split('/').pop()} is not a normal folder; nothing is written there`;
      dir = dirname(dir);
    }
    return null;
  }

  private plan(cli: SharedCli, scope: SharedScope, dir: string, source: Source | null): { plan: FilePlan; existing: Existing } {
    const t = targetFor(cli, scope);
    const file = this.fileOf(cli, scope, dir)!;
    const bad = this.parentProblem(file, dir);
    const existing = bad ? { text: null, problem: bad } : this.existing(file);
    if (existing.problem) return { plan: { action: 'blocked', reason: existing.problem, after: '', removed: [], added: [] }, existing };
    const rel = source?.rel ?? 'CLAUDE.md';
    const text = { block: renderBlock(importTarget(scope, rel, source?.abs ?? join(dir, rel))), rule: renderCursorRule(rel) };
    return { plan: planTarget(t, existing.text, text), existing };
  }

  private blockReason(source: Source | null, plan: FilePlan): string | null {
    if (source === null) return S.copy.sourceNone('here');
    if (source.problem) return S.copy.sourceBlocked(source.problem);
    const found = source.text ? scanSecrets(source.text) : [];
    if (found.length > 0) return S.copy.secretWarn(secretKinds(found));
    return plan.action === 'blocked' ? (plan.reason ?? 'blocked') : null;
  }

  private row(cli: SharedCli, p: SharedScopeParams, dir: string, source: Source | null): SharedCliRow {
    const own = targetFor(cli, p.scope);
    const r = this.resolve(cli, p.scope);
    const writes = r.target.how === 'block' || r.target.how === 'rule-file';
    const file = writes ? this.fileOf(r.cli, p.scope, dir) : null;
    const plan = writes ? this.plan(r.cli, p.scope, dir, source) : null;
    const found = source?.text ? scanSecrets(source.text) : [];
    const problem = source?.problem ?? (found.length > 0 ? S.copy.secretWarn(secretKinds(found)) : null);
    const st = sharedStatus({
      target: r.target, source: source?.rel ?? null, sourceProblem: problem, plan: plan?.plan ?? null,
      orphan: source === null && (plan?.existing.text?.includes(S.markers.begin) ?? false),
    });
    const canApply = own.how !== 'shares' && writes && source !== null && problem === null && plan !== null && ['create', 'append', 'update'].includes(plan.plan.action);
    const undo = this.d.quiet.list().find((e) => e.kind === S.kind && e.undoneAt === null && e.cli === r.cli && e.projectId === (p.scope === 'user' ? null : (p.projectId ?? null)));
    return {
      cli, name: S.cliName[cli], how: own.how, confidence: own.confidence,
      note: own.how === 'native' && source ? S.copy.nativeLine(source.rel) : own.note,
      status: st.status, ...(st.reason ? { reason: st.reason } : {}), file, canApply, undoId: own.how === 'shares' ? null : (undo?.id ?? null),
    };
  }

  // ---- writing ----

  private write(file: string, plan: FilePlan, created: boolean): void {
    mkdirSync(dirname(file), { recursive: true });
    if (created) {
      writeFileSync(file, plan.after, { flag: 'wx', mode: S.fileMode }); // 'wx': never replaces a file that appeared meanwhile
      return;
    }
    this.replace(file, plan.after);
  }

  private replace(file: string, text: string): void {
    const mode = existsSync(file) ? statSync(file).mode & S.permBits : S.fileMode;
    const tmp = join(dirname(file), `.${process.pid}.${(this.d.now ?? Date.now)()}.idx-tmp`);
    writeFileSync(tmp, text, { flag: 'wx', mode });
    renameSync(tmp, file);
  }

  /** Put back what was added: the block, the file when the app made it and nothing else is in it, or the rule file. Throws when it cannot be done safely. */
  private undo(e: { cli: string; file: string; projectId: string | null; createdFile?: boolean | undefined }, backupPath: (name: string) => string): void {
    const scope: SharedScope = e.projectId === null ? 'user' : 'project';
    const cli: SharedCli = e.cli === 'cursor' ? 'cursor' : 'gemini';
    const l = lstatSync(e.file, { throwIfNoEntry: false });
    if (!l) return; // already gone
    if (l.isSymbolicLink() || !l.isFile()) throw new Error(`${e.file.split('/').pop()} is not a regular file; left alone`);
    const text = readFileSync(e.file, 'utf8');
    const t = takeBack(targetFor(cli, scope), text, e.createdFile === true);
    if (t.blocked) throw new Error(t.blocked);
    if (!t.changed) return;
    const backup = backupPath(e.file.split('/').pop() ?? 'file');
    mkdirSync(dirname(backup), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    writeFileSync(backup, text, { mode: DATA_PERMISSIONS.fileMode });
    if (t.deleteFile) unlinkSync(e.file);
    else this.replace(e.file, t.text);
  }
}
