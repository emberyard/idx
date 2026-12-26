import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, offeredModes, type CodexGate } from '@idx/adapter-codex';
import { CODEX_CLI } from '@idx/protocol/config';
import type { CodexSafety } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/**
 * IDX-1167 (safety follow-up): the one place that decides what Codex may do in IDX before anything has run against a real Codex.
 *
 *  1. `enabled`: the Labs switch "Codex as an agent" (ships Off). Off = Codex is offered nowhere; past Codex chats stay read-only.
 *  2. `verified`: the owner's live check is recorded for the INSTALLED build. Without it only Plan only and Ask first run.
 *  3. `blocked`: the owner's own Codex setup could act with no IDX approval. Read only, never written, never sent anywhere:
 *       - `<codex home>/rules/*.rules` with an allow rule (a `prefix_rule` whose decision is not `prompt` or `forbidden`; allow is the default),
 *       - `<codex home>/config.toml` naming an MCP server (`[mcp_servers.<name>]`) that is not `enabled = false`.
 *     IDX cannot tell which tool of a server Codex asks about, so any enabled server counts. Only names and counts are kept: nothing from
 *     the files (env values, tokens) is stored, logged or sent. `auth.json` is never opened. A project's own `.codex/config.toml` is not read.
 *
 * `codexVerified` is written ONLY by `recordVerified` (the host method `codex.verify`, the owner's step) and by nothing else.
 */

export interface CodexSafetyDeps {
  db: Db;
  /** The Codex home (`$CODEX_HOME`, else `~/.codex`). Tests pass a temp folder: nothing outside it is read. */
  codexHome?: (() => string) | undefined;
  /** The Labs switch (project-less: on or limited counts as offered). */
  enabled: () => boolean;
  /** The installed Codex build (`codex --version`), or undefined when unknown. */
  version: () => string | undefined;
  now?: (() => number) | undefined;
}

export interface VerifiedRecord { version: string; at: number; sessionId: string; approvals: number }
export interface Blocked { kind: 'rules' | 'mcp'; reason: string; detail?: string | undefined }

/** One `prefix_rule(...)` block per call; allow is the default decision, so only an explicit prompt or forbidden is safe. */
export function allowRuleCount(text: string): number {
  const stripped = text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
  const blocks = stripped.split(/\bprefix_rule\s*\(/).slice(1);
  return blocks.filter((b) => !/decision\s*=\s*["'](?:prompt|forbidden)["']/.test(b)).length;
}

/** Names of `[mcp_servers.<name>]` tables in a config.toml that are not switched off. No value is read. */
export function mcpServerNames(toml: string): string[] {
  const names = new Map<string, boolean>(); // name -> enabled
  let current: string | undefined;
  for (const raw of toml.split('\n')) {
    const line = raw.trim();
    const head = /^\[\s*mcp_servers\s*\.\s*("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\s*(?:\.[^\]]*)?\]$/.exec(line);
    if (head) {
      const name = head[1]!.replace(/^["']|["']$/g, '');
      current = name; // a sub-table (env, headers) belongs to the same server
      if (!names.has(name)) names.set(name, true);
      continue;
    }
    if (line.startsWith('[')) { current = undefined; continue; }
    if (current !== undefined && /^enabled\s*=\s*false\b/.test(line)) names.set(current, false);
  }
  return [...names].filter(([, on]) => on).map(([n]) => n);
}

export class CodexSafetyService {
  constructor(private readonly d: CodexSafetyDeps) {}

  private home(): string { return this.d.codexHome?.() ?? process.env['CODEX_HOME'] ?? join(homedir(), '.codex'); }

  /** Read only. A file that cannot be read counts as a risk (unknown is never "fine"). */
  scan(): Blocked[] {
    const out: Blocked[] = [];
    const rulesDir = join(this.home(), 'rules');
    if (existsSync(rulesDir)) {
      let allow = 0;
      const files: string[] = [];
      try {
        for (const f of readdirSync(rulesDir)) {
          if (!f.endsWith('.rules')) continue;
          const p = join(rulesDir, f);
          try {
            if (!statSync(p).isFile()) continue;
            const n = allowRuleCount(readFileSync(p, 'utf8'));
            if (n > 0) { allow += n; files.push(f); }
          } catch { allow += 1; files.push(`${f} (unreadable)`); }
        }
      } catch { allow += 1; files.push('rules (unreadable)'); }
      if (allow > 0) out.push({ kind: 'rules', reason: CODEX_CLI.gate.rules, detail: `${allow} allow rule${allow === 1 ? '' : 's'} in ${files.join(', ')}` });
    }
    const cfg = join(this.home(), 'config.toml');
    if (existsSync(cfg)) {
      try {
        const names = mcpServerNames(readFileSync(cfg, 'utf8'));
        if (names.length > 0) out.push({ kind: 'mcp', reason: CODEX_CLI.gate.mcp, detail: `${names.length} MCP server${names.length === 1 ? '' : 's'}: ${names.slice(0, 8).join(', ')}` });
      } catch { out.push({ kind: 'mcp', reason: CODEX_CLI.gate.mcp, detail: 'config.toml could not be read' }); }
    }
    return out;
  }

  /** The recorded live check, or undefined (also when the row is unreadable). */
  record(): VerifiedRecord | undefined {
    const r = this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(CODEX_CLI.verifiedKey) as { value: string } | undefined;
    if (!r) return undefined;
    try {
      const v = JSON.parse(r.value) as Partial<VerifiedRecord>;
      return typeof v.version === 'string' && typeof v.at === 'number' && typeof v.sessionId === 'string' && typeof v.approvals === 'number' ? { version: v.version, at: v.at, sessionId: v.sessionId, approvals: v.approvals } : undefined;
    } catch { return undefined; }
  }

  /** Verified = a record for exactly the installed build, which is at or above the minimum. An unknown installed version is never verified. */
  isVerified(): boolean {
    const rec = this.record();
    const now = this.d.version();
    return rec !== undefined && now !== undefined && rec.version === now && compareVersions(now, CODEX_CLI.minVersion) >= 0;
  }

  /** What the driver reads before a start, a mode change and each turn. */
  gate(): CodexGate {
    const blocked = this.scan();
    return { verified: this.isVerified(), ...(blocked.length > 0 ? { blocked: blocked.map((b) => ({ kind: b.kind, reason: b.reason })) } : {}) };
  }

  state(): CodexSafety {
    const g = this.gate();
    const rec = this.record();
    const installed = this.d.version();
    return {
      enabled: this.d.enabled(), verified: g.verified,
      ...(rec ? { verifiedVersion: rec.version } : {}), ...(installed ? { installedVersion: installed } : {}),
      blocked: this.scan().map((b) => ({ kind: b.kind, reason: b.reason, ...(b.detail ? { detail: b.detail } : {}) })),
      modes: offeredModes(g),
    };
  }

  /**
   * THE OWNER'S STEP (`codex.verify`). Records `codexVerified` only when every check passes; otherwise writes nothing and says what failed.
   * Evidence comes from IDX's own database: a Codex chat, in Ask first, in which a write (edit or file write) came to IDX as an approval the
   * person answered Allow. It starts no Codex and sends no prompt.
   */
  recordVerified(sessionId: string): CodexSafety {
    const problems: string[] = [];
    const installed = this.d.version();
    if (installed === undefined) problems.push('The installed Codex version is not known. Check Codex first (Settings > Agents and accounts).');
    else if (compareVersions(installed, CODEX_CLI.minVersion) < 0) problems.push(CODEX_CLI.tooOldHint(installed, CODEX_CLI.minVersion));
    const s = this.d.db.prepare('SELECT kind, permission_mode AS mode FROM sessions WHERE id = ?').get(sessionId) as { kind: string; mode: string | null } | undefined;
    if (!s) problems.push('That chat does not exist.');
    else if (s.kind !== 'codex') problems.push('That chat is not a Codex chat.');
    else if (s.mode !== CODEX_CLI.verify.needsMode) problems.push('The check needs a Codex chat in Ask first.');
    const writes = s?.kind === 'codex'
      ? (this.d.db.prepare(`SELECT COUNT(*) AS n FROM permissions WHERE session_id = ? AND tool IN (${CODEX_CLI.verify.writeKinds.map(() => '?').join(',')}) AND resolved_as IN ('allow','always')`).get(sessionId, ...CODEX_CLI.verify.writeKinds) as { n: number }).n
      : 0;
    if (s?.kind === 'codex' && writes < CODEX_CLI.verify.minApprovals) problems.push('No change in that chat (a file change, a command or an access request) came to you as an approval you allowed. Ask Codex to create a file in a scratch folder and allow it.');
    for (const b of this.scan()) problems.push(`${b.reason}${b.detail ? ` (${b.detail})` : ''}`);
    if (problems.length > 0) return { ...this.state(), problems };
    const rec: VerifiedRecord = { version: installed!, at: (this.d.now ?? Date.now)(), sessionId, approvals: writes };
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(CODEX_CLI.verifiedKey, JSON.stringify(rec));
    return this.state();
  }
}
