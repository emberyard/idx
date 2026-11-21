import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { TOOLBOX, toolboxAgentName } from '@idx/protocol/config-toolbox';
import type { ToolboxPreview } from '@idx/protocol/schemas';
import {
  agentOn, blockHasSecret, codexServerBlock, codexSkillBlock, commandSlug, planMarked, skillLinkPlan, undoMarked,
  type ToolboxItem,
} from '@idx/protocol/toolbox';
import type { QuietFiles } from '../trust/quiet-files.js';

export interface NativeProject { id: string; name: string; path: string }
export interface NativeCtx {
  home: string;
  dataDir: string;
  projects: { list(): NativeProject[] };
  quiet: QuietFiles;
  /** Plain values already in memory, so a preview can refuse a block that contains one. */
  secrets: readonly string[];
}

const NATIVE = new Set(['claude', 'gemini', 'codex']);

/** What Apply would write. Nothing is written. */
export function previewNative(items: readonly ToolboxItem[], agent: string, scope: 'user' | 'project', projectId: string | undefined, ctx: NativeCtx): ToolboxPreview {
  const project = scope === 'project' ? ctx.projects.list().find((p) => p.id === projectId) : undefined;
  if (!NATIVE.has(agent) || (scope === 'project' && !project)) {
    return { agent, files: [], note: TOOLBOX.copy.nothingToWrite };
  }
  const mine = items.filter((i) => i.enabled && agentOn(i, agent) && i.scope === scope && (scope === 'user' || i.projectId === projectId));
  const files: ToolboxPreview['files'] = [];
  if (agent === 'codex') {
    const toml = codexFile(ctx.home, project?.path);
    const servers = codexServerBlock(mine.filter((i) => i.kind === 'server' && i.transport === 'stdio' && i.command).map((i) => ({
      name: i.name, command: i.command!, args: i.args, envNames: Object.keys(i.env),
    })));
    const skills = codexSkillBlock(mine.filter((i) => i.kind === 'skill').map((i) => skillDir(ctx.dataDir, i.id)));
    if (mine.some((i) => i.kind === 'server' && i.command)) files.push(markedPreview(toml, servers, TOOLBOX.markers));
    if (mine.some((i) => i.kind === 'skill')) files.push(markedPreview(toml, skills, TOOLBOX.skillMarkers));
  } else {
    for (const skill of mine.filter((i) => i.kind === 'skill')) {
      const link = skillLink(ctx.home, project?.path, agent, commandSlug(skill.name));
      const state = linkState(link, ctx.dataDir);
      const plan = skillLinkPlan(state);
      files.push({ file: link, action: plan.action, ...(plan.reason ? { reason: plan.reason } : {}), removed: [], added: plan.action === 'link' ? [skillDir(ctx.dataDir, skill.id)] : [] });
    }
  }
  if (files.length === 0) return { agent, files: [], note: TOOLBOX.copy.nothingToWrite };
  const blocked = files.find((f) => f.action === 'blocked');
  return { agent, files, note: blocked?.reason ?? `${TOOLBOX.copy.previewIntro} ${TOOLBOX.copy.secretNote}` };
}

/** Writes only a marked block or a symlink the app owns, after a backup. */
export function applyNative(items: readonly ToolboxItem[], agent: string, scope: 'user' | 'project', projectId: string | undefined, ctx: NativeCtx): string {
  const preview = previewNative(items, agent, scope, projectId, ctx);
  if (preview.files.length === 0 || preview.files.every((f) => f.action === 'unchanged' || f.action === 'blocked')) return preview.note;
  const project = scope === 'project' ? ctx.projects.list().find((p) => p.id === projectId) : undefined;
  const cli = agent === 'gemini' ? 'gemini' : agent === 'codex' ? 'codex' : 'claude';
  const mine = items.filter((i) => i.enabled && agentOn(i, agent) && i.scope === scope && (scope === 'user' || i.projectId === projectId));
  if (agent === 'codex') {
    const file = codexFile(ctx.home, project?.path);
    const servers = mine.filter((i) => i.kind === 'server' && i.transport === 'stdio' && i.command);
    const skills = mine.filter((i) => i.kind === 'skill');
    if (servers.length > 0) writeMarked(file, codexServerBlock(servers.map((i) => ({ name: i.name, command: i.command!, args: i.args, envNames: Object.keys(i.env) }))), TOOLBOX.markers, 'servers', cli, project, ctx);
    if (skills.length > 0) writeMarked(file, codexSkillBlock(skills.map((i) => skillDir(ctx.dataDir, i.id))), TOOLBOX.skillMarkers, 'skills', cli, project, ctx);
  } else {
    for (const skill of mine.filter((i) => i.kind === 'skill')) {
      const link = skillLink(ctx.home, project?.path, agent, commandSlug(skill.name));
      const plan = skillLinkPlan(linkState(link, ctx.dataDir));
      if (plan.action !== 'link') continue;
      mkdirSync(dirname(link), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      symlinkSync(skillDir(ctx.dataDir, skill.id), link);
      ctx.quiet.add({ cli, kind: TOOLBOX.kind, projectId: project?.id ?? null, projectName: project?.name ?? null, file: link, backup: null, choice: 'once', createdFile: true, marker: 'link' } as Parameters<QuietFiles['add']>[0]);
    }
  }
  return TOOLBOX.copy.applyDone;
}

/** Puts a Toolbox change back: a symlink the app made, or one marked block. */
export function undoToolboxFile(file: string, createdFile: boolean, marker: string | undefined, dataDir: string): void {
  if (marker === 'link' || marker === undefined && isOurLink(file, dataDir)) {
    try {
      if (isOurLink(file, dataDir)) unlinkSync(file);
    } catch { /* already gone */ }
    return;
  }
  if (!existsSync(file)) return;
  const markers = marker === 'skills' ? TOOLBOX.skillMarkers : TOOLBOX.markers;
  const plan = undoMarked(readFileSync(file, 'utf8'), createdFile, markers);
  if (plan.blocked || !plan.changed) return;
  if (plan.deleteFile) { try { unlinkSync(file); } catch { /* already gone */ } return; }
  writeFileSync(file, plan.text, { mode: TOOLBOX.fileMode });
}

function writeMarked(file: string, block: string, markers: { begin: string; end: string }, which: 'servers' | 'skills', cli: 'claude' | 'gemini' | 'codex', project: NativeProject | undefined, ctx: NativeCtx): void {
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const plan = planMarked(existing, block, markers);
  if (plan.action === 'blocked' || plan.action === 'unchanged') return;
  if (blockHasSecret(plan.after, ctx.secrets)) throw new Error(TOOLBOX.copy.secretNote);
  const backup = ctx.quiet.backupOf(file);
  mkdirSync(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  writeFileSync(file, plan.after, { mode: TOOLBOX.fileMode });
  ctx.quiet.add({
    cli, kind: TOOLBOX.kind, projectId: project?.id ?? null, projectName: project?.name ?? toolboxAgentName(cli),
    file, backup, choice: 'once', createdFile: existing === null, marker: which,
  } as Parameters<QuietFiles['add']>[0]);
}

function markedPreview(file: string, block: string, markers: { begin: string; end: string }): ToolboxPreview['files'][number] {
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const plan = planMarked(existing, block, markers);
  return { file, action: plan.action, ...(plan.reason ? { reason: plan.reason } : {}), removed: plan.removed, added: plan.added };
}

function codexFile(home: string, projectPath: string | undefined): string {
  return projectPath ? join(projectPath, '.codex', 'config.toml') : join(home, '.codex', 'config.toml');
}

function skillLink(home: string, projectPath: string | undefined, agent: string, name: string): string {
  const folder = agent === 'gemini' ? '.gemini' : '.claude';
  const root = projectPath ? join(projectPath, folder, 'skills') : join(home, folder, 'skills');
  return join(root, name);
}

function skillDir(dataDir: string, id: string): string {
  return join(dataDir, TOOLBOX.skillsDir, id);
}

function linkState(link: string, dataDir: string): 'missing' | 'ours' | 'other' {
  try {
    const st = lstatSync(link);
    if (!st.isSymbolicLink()) return 'other';
    return isOurLink(link, dataDir) ? 'ours' : 'other';
  } catch { return 'missing'; }
}

function isOurLink(link: string, dataDir: string): boolean {
  try {
    if (!lstatSync(link).isSymbolicLink()) return false;
    const target = resolve(dirname(link), readlinkSync(link));
    const root = resolve(dataDir, TOOLBOX.skillsDir);
    return target === root || target.startsWith(`${root}/`);
  } catch { return false; }
}
