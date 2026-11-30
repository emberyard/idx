import { ACCOUNT_DIAGNOSE } from './config.js';

/**
 * IDX-289: the pure part of Settings ▸ Accounts ▸ Diagnose. The host reads the facts (folder, links, the CLI's own status) and this
 * turns them into findings: one plain next step per problem, and a Repair only where the fix is small, local and explainable.
 * Nothing here touches the disk, a CLI or a secret.
 */
export type DiagnoseClass = 'subscription' | 'api-key' | 'cloud' | 'none';

export interface DiagnoseLinkFact {
  id: string; label: string; source: string; target: string;
  state: 'linked' | 'own' | 'not-shared' | 'missing' | 'copy-clean' | 'refreshed' | 'broken';
  /** The account's sharing mode asks for this item. */
  wanted: boolean;
  /** The user's own file at `source` exists (a re-link needs it). */
  sourceExists: boolean;
}

export interface DiagnoseFacts {
  cls: DiagnoseClass;
  /** "Claude", "Gemini CLI"… for the install step. */
  cliName: string;
  /** What to tell a person whose sign-in happens outside the app (kinds with no Sign in button). */
  outsideSignInHint?: string | undefined;
  folder?: string | undefined;
  folderState?: 'ok' | 'missing' | 'unreadable' | 'not-a-folder' | undefined;
  links: DiagnoseLinkFact[];
  cli: { found: boolean; timedOut?: boolean | undefined; errored?: boolean | undefined; signedIn?: boolean | undefined };
  /** A saved key / token exists (metered kinds). Never its value. */
  credentialPresent?: boolean | undefined;
  /** The account's setup is unfinished (resolveLaunch refused): the host's own words. */
  incomplete?: string | undefined;
  folderMatches?: boolean | undefined;
  outranking: string[];
  /** IDX-1418: your plugins (ON) and MCP servers that a Share my setup account does not have (names; never a value). */
  setupGap?: { plugins: string[]; mcp: string[]; withoutKeys?: string[] | undefined; settingsFile: string; mcpFile: string } | undefined;
  /**
   * IDX-1508: how many days Claude keeps chats under this account's folder (`days`, the CLI default when no file sets it) against your
   * own setup (`yours`). `target` is what a Repair writes; `exists` = a settings file is there (a Repair backs it up first).
   * Absent = not a Claude account folder, or a link to your own settings.
   */
  retention?: { days: number; yours: number; target: number; file: string; exists: boolean } | undefined;
}

export interface DiagnoseRepair { id: string; label: string; willDo: string }
export interface DiagnoseFinding { id: string; title: string; next: string; repair?: DiagnoseRepair | undefined }

const F = ACCOUNT_DIAGNOSE.copy.findings;

/** Repair ids: `make-folder`, `relink:<item id>`, `share-sync` (IDX-1418), `retention` (IDX-1508). The host re-runs the diagnosis and refuses an id that is not offered right now. */
export function diagnoseFindings(f: DiagnoseFacts): DiagnoseFinding[] {
  const out: DiagnoseFinding[] = [];
  const fix = (willDo: string, id: string): DiagnoseRepair => ({ id, label: ACCOUNT_DIAGNOSE.copy.repair, willDo });
  if (f.incomplete) out.push({ id: 'setup-incomplete', title: F.setupIncomplete.title, next: F.setupIncomplete.next(f.incomplete) });
  if (f.folder && f.folderState === 'missing') out.push({ id: 'folder-missing', title: F.folderMissing.title, next: F.folderMissing.next(f.folder), repair: fix(F.folderMissing.willDo(f.folder), 'make-folder') });
  if (f.folder && f.folderState === 'unreadable') out.push({ id: 'folder-unreadable', title: F.folderUnreadable.title, next: F.folderUnreadable.next(f.folder) });
  if (f.folder && f.folderState === 'not-a-folder') out.push({ id: 'folder-not-a-folder', title: F.folderNotFolder.title, next: F.folderNotFolder.next(f.folder) });
  if (f.folderState === 'ok' || f.folderState === undefined) {
    for (const l of f.links) {
      if (l.state === 'broken') {
        out.push({
          id: `link-broken:${l.id}`, title: F.linkBroken.title(l.label),
          next: l.sourceExists ? F.linkBroken.next(l.label) : F.linkBroken.nextNoSource(l.label, l.source),
          ...(l.sourceExists ? { repair: fix(F.linkBroken.willDo(l.target, l.source), `relink:${l.id}`) } : {}),
        });
      } else if (l.wanted && l.state === 'not-shared' && l.sourceExists) {
        out.push({ id: `link-missing:${l.id}`, title: F.linkMissing.title(l.label), next: F.linkMissing.next(l.label), repair: fix(F.linkMissing.willDo(l.target, l.source), `relink:${l.id}`) });
      }
    }
  }
  const r = f.retention;
  if ((f.folderState === 'ok' || f.folderState === undefined) && r && r.days < r.yours) {
    out.push({ id: 'retention-short', title: F.retentionShort.title(r.days), next: F.retentionShort.next(r.yours), repair: fix(F.retentionShort.willDo(r.file, r.target, r.exists), 'retention') });
  }
  const g = f.setupGap;
  if ((f.folderState === 'ok' || f.folderState === undefined) && g && g.plugins.length + g.mcp.length > 0) {
    const names = [...g.plugins.map((x) => x.split('@')[0] ?? x), ...g.mcp];
    const shown = names.length > 6 ? F.setupGap.more(names.slice(0, 6).join(', '), names.length - 6) : names.join(', ');
    out.push({ id: 'setup-gap', title: F.setupGap.title(g.plugins.length, g.mcp.length), next: F.setupGap.next(shown), repair: fix(F.setupGap.willDo(g.settingsFile, g.mcpFile), 'share-sync') });
  }
  // Shared, but without the keys they had: said once, plainly; nothing to repair (the keys are never copied).
  if ((f.folderState === 'ok' || f.folderState === undefined) && g?.withoutKeys && g.withoutKeys.length > 0) {
    out.push({ id: 'mcp-without-keys', title: F.setupGap.withoutKeysTitle(g.withoutKeys.length), next: F.setupGap.withoutKeysNext(g.withoutKeys.join(', ')) });
  }
  if (!f.cli.found) out.push({ id: 'cli-missing', title: F.cliMissing.title, next: F.cliMissing.next(f.cliName) });
  else if (f.cli.timedOut) out.push({ id: 'timed-out', title: F.timedOut.title, next: F.timedOut.next(ACCOUNT_DIAGNOSE.statusTimeoutMs / 1000) });
  else if (f.cli.errored) out.push({ id: 'status-error', title: F.statusError.title, next: F.statusError.next });
  if (f.cli.found && f.folderMatches === false) out.push({ id: 'wrong-folder', title: F.wrongFolder.title, next: F.wrongFolder.next });
  if (f.cli.found && !f.cli.timedOut && !f.cli.errored && f.cli.signedIn === false && !f.incomplete) {
    out.push(f.cls === 'none' && f.outsideSignInHint
      ? { id: 'signed-out', title: F.signedOutOutside.title, next: F.signedOutOutside.next(f.outsideSignInHint) }
      : { id: 'signed-out', title: F.signedOut.title, next: F.signedOut.next });
  }
  if ((f.cls === 'api-key' || f.cls === 'cloud') && f.credentialPresent === false && !f.incomplete) out.push({ id: 'credential-missing', title: F.credentialMissing.title, next: F.credentialMissing.next });
  if (f.outranking.length > 0) out.push({ id: 'outranked', title: F.outranked.title, next: F.outranked.next(f.outranking.join(', ')) });
  return out;
}
