import { PRODUCT_NAME } from './config.js';

/**
 * IDX-736 One brain for every CLI, slice 1: "Shared instructions". Claude Code already loads the person's own CLAUDE.md (user and
 * project). The other CLIs do not. This table says, per CLI, how each one loads instructions (verified table:
 * docs/design/one-brain/inventory.md) and what IDX may write so that it loads the same text. Rules only: no model, no network.
 *
 * Standing rules (also in CLAUDE.md): the source (`~/.claude/CLAUDE.md`, the project's CLAUDE.md) is only ever READ and is never
 * changed; the CLI gets a POINTER to it (an import line), never a copy, so nothing is duplicated or leaked into a second file; IDX
 * writes only inside its own marked block or in a file it created with its own name; nothing is written until the person presses
 * Apply for that CLI, after a preview of the exact lines; every write is backed up and listed in Settings > Trust and permissions > Files IDX changed, with
 * Undo. One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

export const SHARED_INSTRUCTIONS_CLIS = ['gemini', 'antigravity', 'grok', 'cursor'] as const;
export type SharedCli = (typeof SHARED_INSTRUCTIONS_CLIS)[number];
export type SharedScope = 'user' | 'project';
/** How a CLI is brought in line. `block` = a marked block in a file the CLI reads; `rule-file` = a whole file IDX created; `native` = the CLI reads the source on its own; `shares` = it reads another CLI's file; `unavailable` = nothing safe to write. */
export type SharedHow = 'block' | 'rule-file' | 'native' | 'shares' | 'unavailable';
/** `docs` = the vendor's page says so; `third-party` = only unofficial sources; `unconfirmed` = needs the Mac check in inventory.md. */
export type SharedConfidence = 'docs' | 'third-party' | 'unconfirmed';

export interface SharedTarget {
  how: SharedHow;
  /** block / rule-file: the file, relative to the project folder (project) or to the home folder (user). */
  file?: string;
  /** shares: the CLI whose file it reads. */
  with?: SharedCli;
  /** unavailable: why, in plain words. */
  reason?: string;
  confidence: SharedConfidence;
  /** One plain sentence under the CLI's name: where it will load this from. */
  note: string;
}

export const SHARED_INSTRUCTIONS = {
  section: 'Shared instructions',
  intro: `Claude Code reads your CLAUDE.md. The other agents do not. ${PRODUCT_NAME} can point each of them at the same file, so you keep one set of instructions and edit it in one place. Your CLAUDE.md is only read and never changed. Nothing is written until you press Apply for an agent, after you have seen the exact lines.`,
  /** The block added inside a file that is the person's own. Removal looks for these two lines only. */
  markers: { begin: '<!-- idx-shared-instructions:begin -->', end: '<!-- idx-shared-instructions:end -->' },
  /** The line a rule file created by IDX carries, so IDX can tell it from one the person wrote. */
  ownedMark: '<!-- idx-shared-instructions: this file was created by the app; Undo in Settings removes it -->',
  /** The entry kind in Settings > Trust and permissions > Files IDX changed. */
  kind: 'shared-instructions',
  clis: SHARED_INSTRUCTIONS_CLIS,
  cliName: { gemini: 'Gemini CLI', antigravity: 'Antigravity', grok: 'Grok Build', cursor: 'Cursor' } as Record<SharedCli, string>,
  /** The source of the person's instructions, first existing wins. Project paths are relative to the folder, the user path to the home folder. */
  source: {
    project: ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md'] as readonly string[],
    user: ['.claude/CLAUDE.md'] as readonly string[],
  },
  /** A source or target larger than this is left alone (reported, not read further). */
  maxFileBytes: 262144,
  charsPerToken: 4,
  /** The new file permission: like any file of a project. An existing file keeps its own bits. */
  fileMode: 0o644,
  permBits: 0o777,
  /** Where the Cursor rule file goes, and what it says. */
  cursorRule: {
    frontmatter: ['---', 'description: Your own instructions, shared from your CLAUDE.md', 'alwaysApply: true', '---'] as readonly string[],
  },
  /**
   * What each CLI does for each scope (inventory.md has the sources). Gemini: documented `@file` import in GEMINI.md. Antigravity:
   * reported (third-party only) to read GEMINI.md and AGENTS.md from where it starts. Grok: documented to read CLAUDE.md and
   * AGENTS.md in every folder; its global file name is unconfirmed, so IDX offers nothing there and writes nothing into ~/.grok.
   * Cursor: documented `.cursor/rules/*.mdc` (editor docs; the CLI is unconfirmed) and no user-level file.
   */
  targets: {
    gemini: {
      project: { how: 'block', file: 'GEMINI.md', confidence: 'docs', note: 'Loaded from GEMINI.md in the project. A short block imports your CLAUDE.md.' },
      user: { how: 'block', file: '.gemini/GEMINI.md', confidence: 'docs', note: 'Loaded from ~/.gemini/GEMINI.md for every project. A short block imports your ~/.claude/CLAUDE.md.' },
    },
    antigravity: {
      project: { how: 'shares', with: 'gemini', confidence: 'third-party', note: 'Reported to read GEMINI.md from the folder it starts in, so it uses the Gemini CLI file. Google publishes nothing on this yet.' },
      user: { how: 'shares', with: 'gemini', confidence: 'third-party', note: 'Reported to read ~/.gemini/GEMINI.md, the same file as Gemini CLI. Google publishes nothing on this yet.' },
    },
    grok: {
      project: { how: 'native', confidence: 'docs', note: 'Reads CLAUDE.md and AGENTS.md in the project on its own. Nothing to write.' },
      user: { how: 'unavailable', confidence: 'unconfirmed', reason: `The file Grok reads for your own instructions in ~/.grok is not confirmed yet, and ${PRODUCT_NAME} does not write into ~/.grok.`, note: 'Not available yet.' },
    },
    cursor: {
      project: { how: 'rule-file', file: '.cursor/rules/idx-shared-instructions.mdc', confidence: 'unconfirmed', note: 'Loaded from its own rule file in .cursor/rules. Cursor documents this for the editor; the command-line agent is not confirmed yet.' },
      user: { how: 'unavailable', confidence: 'docs', reason: 'Cursor keeps your own rules in its app settings, not in a file.', note: 'Not available: Cursor has no user-level file.' },
    },
  } as Record<SharedCli, Record<SharedScope, SharedTarget>>,
  /** Patterns that look like a secret. Only the kind and the line number are ever shown; the text matched is never kept. */
  secretPatterns: [
    { id: 'private-key', label: 'a private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { id: 'aws-key', label: 'an AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
    { id: 'api-key', label: 'an API key', re: /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/ },
    { id: 'assigned-secret', label: 'a password or token', re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?[A-Za-z0-9/+_.=-]{12,}/i },
  ] as readonly { id: string; label: string; re: RegExp }[],
  status: {
    'in-sync': 'In sync',
    'out-of-date': 'Out of date',
    'not-set-up': 'Not set up',
    'not-available': 'Not available',
  } as const,
  copy: {
    userTitle: 'Your instructions, for every project',
    projectTitle: 'This project',
    projectLabel: 'Project',
    noProjects: 'Add a project to set up its instructions.',
    sourceLabel: 'Source',
    sourceNone: (where: string): string => `No CLAUDE.md found ${where}. Create one and the other agents can follow it.`,
    sourceLine: (path: string, tokens: number): string => `${path} · about ${tokens} tokens · only read, never changed`,
    sourceBlocked: (reason: string): string => `The source cannot be used: ${reason}`,
    secretWarn: (kinds: string): string => `The source looks like it contains ${kinds}. Every agent would read it, so nothing is written until that is removed.`,
    previewButton: 'Preview and apply',
    reviewButton: 'Preview',
    updateButton: 'Preview and update',
    undoButton: 'Undo',
    previewTitle: (cli: string): string => `Set up ${cli}?`,
    previewIntro: 'Exactly this will be written. Nothing else is touched. A copy of the file is kept first.',
    applyButton: 'Apply',
    cancel: 'Cancel',
    where: 'File',
    tokens: (n: number): string => `about ${n} tokens`,
    action: { create: 'Create the file', append: 'Add a block to the end of the file', update: 'Replace the block added before', unchanged: 'Already up to date', blocked: 'Not written' },
    noDiff: 'No change to this file.',
    applied: (cli: string): string => `${cli} set up`,
    undone: (cli: string): string => `${cli} put back`,
    applyFailed: "Couldn't apply",
    undoFailed: "Couldn't undo",
    nativeLine: (src: string): string => `Reads ${src} on its own.`,
    sharesLine: (name: string): string => `Uses the ${name} file.`,
    listedIn: `Every change is listed in Settings > Trust and permissions > Files ${PRODUCT_NAME} changed, with Undo.`,
    changeMark: (cli: string, project: string | null): string => `${cli}: read your CLAUDE.md${project ? ` in ${project}` : ' for every project'}`,
    later: 'Not in this version: Claude’s saved memory, .claude/rules, skills and MCP servers.',
    pickHint: 'Choose a project to see its agents.',
  },
  /** What the import line says for each CLI's block (the path is relative to the file that holds it, or absolute for the user scope). */
  importLine: (path: string): string => `@${path}`,
  blockLines: {
    heading: '## Shared instructions',
    intro: (product: string): string => `Added by ${product} from its Settings. It points at your own instructions file so every agent reads the same text. Edit that file, not this block. Remove it from Settings (Undo), or delete the lines between the two markers.`,
  },
} as const;
