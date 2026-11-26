import { DAY_MS } from '@idx/protocol/config';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { SYNC_CHECK, type SyncRuleId } from '@idx/protocol/config-sync-check';
import type { Project, SyncCheckResult, SyncFinding, SyncNote } from '@idx/protocol/schemas';
import { chatMissesPr, githubBase, gitLogArgs, keysIn, lacksKey, mergedKeys, parseGitLog, prNumberOf, undocumentedCode, type SyncCommit } from '@idx/protocol/sync-check';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import { labelTicketOf, type ChatRecapReader } from '../recap/chat-recap.js';
import { makeGitRunner, type RunGit } from '../projects/project-cards.js';

const C = SYNC_CHECK.copy;

export interface SyncCheckDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  labs: Pick<LabsService, 'allows' | 'state'>;
  projects: { list(opts?: { includeArchived?: boolean }): Project[] };
  recap: Pick<ChatRecapReader, 'recap'>;
  /** The Jira connector (IDX-726), if the host has it. `status().configured` false = the rule that needs it does not run. */
  jira?: {
    status(): { configured: boolean };
    issueStatus(key: string, projectId?: string | null): Promise<{ key: string; status: string; done: boolean; url: string }>;
  } | undefined;
  /** Tests: a fake git. */
  runGit?: RunGit | undefined;
}

interface SessionRow { id: string; project_id: string; title: string; title_full: string | null; status: string; labels: string | null; at: number }

/**
 * IDX-520 (Labs `diagnostics.sync-check`): the first slice of layer sync. Read-only drift rules, run only when the renderer asks:
 *  1. commit-no-key: merged work (the default branch, first parent) whose subject names no ticket.
 *  2. chat-no-pr: a quiet chat with a ticket key that changed files and has no pull request link.
 *  3. merged-not-done: a ticket key in merged work that Jira shows as not Done (only when the Jira connector is configured).
 *  4. docs-missing: code under apps/ changed with no docs file or changelog line (a heuristic, said so on the line).
 * It writes nothing: git is only asked to log and to print the origin URL, chats are read from IDX's own database, Jira gets read-only GETs.
 * The answer is kept in memory (never stored). One run at a time; a second ask while one runs shares it.
 */
export class SyncCheckService {
  private readonly run: RunGit;
  private cache: { at: number; scope: string; result: SyncCheckResult } | null = null;
  private inFlight: { scope: string; p: Promise<SyncCheckResult> } | null = null;

  constructor(private readonly d: SyncCheckDeps) {
    this.run = d.runGit ?? makeGitRunner({ timeoutMs: SYNC_CHECK.git.timeoutMs, concurrency: SYNC_CHECK.git.concurrency });
  }

  async check(p: { projectId?: string | undefined; refresh?: boolean | undefined } = {}): Promise<SyncCheckResult> {
    if (this.d.labs.state(SYNC_CHECK.labId) === 'off') return this.empty(false);
    // Limited with nothing chosen (the shipped default) is the same as Off: no project is in scope, so this is not a run.
    if (this.d.labs.state(SYNC_CHECK.labId) !== 'on') {
      const any = this.d.projects.list().some((pr) => !pr.quick && this.d.labs.allows(SYNC_CHECK.labId, { projectId: pr.id }) && (p.projectId === undefined || pr.id === p.projectId));
      if (!any) return this.empty(false);
    }
    const scope = p.projectId ?? '';
    const now = this.d.now();
    const c = this.cache;
    if (c && c.scope === scope) {
      const age = now - c.at;
      if (age < (p.refresh === true ? SYNC_CHECK.minRerunMs : SYNC_CHECK.cacheMs)) return c.result;
    }
    if (this.inFlight && this.inFlight.scope === scope) return this.inFlight.p;
    const job = this.compute(p.projectId).catch((err: unknown) => { this.d.log('sync check failed', err); throw err; })
      .then((result) => { this.cache = { at: this.d.now(), scope, result }; return result; })
      .finally(() => { if (this.inFlight?.p === job) this.inFlight = null; });
    this.inFlight = { scope, p: job };
    return job;
  }

  private empty(enabled: boolean): SyncCheckResult {
    return { enabled, ranAt: null, findings: [], more: 0, notes: [], counts: { projects: 0, commits: 0, chats: 0 } };
  }

  private async compute(only?: string): Promise<SyncCheckResult> {
    const now = this.d.now();
    const all = this.d.projects.list().filter((pr) => !pr.quick && (only === undefined || pr.id === only) && this.d.labs.allows(SYNC_CHECK.labId, { projectId: pr.id }));
    const projects = all.slice(0, SYNC_CHECK.maxProjects);
    const notes: SyncNote[] = [];
    if (all.length > projects.length) notes.push({ code: 'partial', text: C.notes.partial(SYNC_CHECK.maxProjects) });
    const byRule = new Map<SyncRuleId, SyncFinding[]>(SYNC_CHECK.rules.map((r) => [r, []]));
    const add = (f: SyncFinding): void => { byRule.get(f.rule)!.push(f); };
    let commitCount = 0; let skipped = 0;
    const merged: Array<{ project: Project; base: string | null; commits: SyncCommit[] }> = [];

    for (const pr of projects) {
      const log = await this.readLog(pr, now);
      if (!log) { skipped++; continue; }
      commitCount += log.commits.length;
      merged.push({ project: pr, base: log.base, commits: log.commits });
      for (const c of log.commits) {
        const where = this.commitOpen(log.base, c);
        if (lacksKey(c)) {
          add({ id: `commit-no-key:${pr.id}:${c.sha}`, rule: 'commit-no-key', projectId: pr.id, projectName: pr.name, title: c.subject, detail: C.rules['commit-no-key'].hint, ticketKey: null, at: c.at, open: where });
        }
        const code = undocumentedCode(c);
        if (code > 0) {
          add({ id: `docs-missing:${pr.id}:${c.sha}`, rule: 'docs-missing', projectId: pr.id, projectName: pr.name, title: c.subject, detail: C.detail.docs(code), ticketKey: keysIn(c.subject)[0] ?? null, at: c.at, open: where });
        }
      }
    }
    if (skipped > 0) notes.push({ code: 'skipped', text: C.notes.skipped(skipped) });

    const chatCount = this.chatRule(projects, now, add);
    await this.jiraRule(merged, notes, add);

    let more = 0;
    const findings: SyncFinding[] = [];
    for (const rule of SYNC_CHECK.rules) {
      const list = byRule.get(rule)!.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id));
      findings.push(...list.slice(0, SYNC_CHECK.maxPerRule));
      more += Math.max(0, list.length - SYNC_CHECK.maxPerRule);
    }
    return { enabled: true, ranAt: this.d.now(), findings, more, notes, counts: { projects: projects.length - skipped, commits: commitCount, chats: chatCount } };
  }

  /** The merged commits of the project's default branch and the GitHub base of its origin (null when not GitHub). null = not readable. */
  private async readLog(pr: Project, now: number): Promise<{ commits: SyncCommit[]; base: string | null } | null> {
    try {
      const since = now - SYNC_CHECK.windowDays * DAY_MS;
      for (const ref of SYNC_CHECK.branchCandidates) {
        const out = await this.run(pr.path, gitLogArgs(ref, since));
        if (out === null) continue; // the ref does not exist here (or git failed): try the next
        const remote = await this.run(pr.path, ['remote', 'get-url', 'origin']);
        return { commits: parseGitLog(out), base: githubBase(remote) };
      }
      return null;
    } catch (err) { this.d.log(`sync check: ${pr.id} git failed`, err); return null; }
  }

  private commitOpen(base: string | null, c: SyncCommit): SyncFinding['open'] {
    if (!base) return null;
    const n = prNumberOf(c.subject);
    return n !== null ? { kind: 'url', url: `${base}/pull/${n}`, label: C.openPr } : { kind: 'url', url: `${base}/commit/${c.sha}`, label: C.openCommit };
  }

  /** Rule 2. Returns how many chats were looked at. */
  private chatRule(projects: Project[], now: number, add: (f: SyncFinding) => void): number {
    if (projects.length === 0) return 0;
    const byId = new Map(projects.map((p) => [p.id, p]));
    let rows: SessionRow[] = [];
    try {
      rows = this.d.db.prepare(`SELECT id, project_id, title, title_full, status, labels, COALESCE(last_activity_at, last_event_at) AS at FROM sessions
        WHERE archived = 0 AND kind <> 'shell' AND COALESCE(last_activity_at, last_event_at) >= ? ORDER BY at DESC LIMIT 1000`)
        .all(now - SYNC_CHECK.windowDays * DAY_MS) as SessionRow[];
    } catch (err) { this.d.log('sync check: chats read failed', err); return 0; }
    const tagged = this.taggedKeys();
    let looked = 0;
    for (const s of rows) {
      const project = byId.get(s.project_id);
      if (!project) continue;
      // The chat's stored ticket label (git branch, or a key the person typed in a title), else the key the person linked in the Jira connector. Never a key found in a title or message text.
      const key = labelTicketOf(s.labels) ?? tagged.get(s.id) ?? null;
      if (!key) continue;
      if (looked >= SYNC_CHECK.maxChats) break;
      looked++;
      try {
        const recap = this.d.recap.recap({ id: s.id, kind: 'claude', ...(key ? { labels: { ticket: key } } : {}) }, null);
        const flagged = chatMissesPr({ ticketKey: key, filesChanged: recap.files.count, hasPr: recap.pr !== null, working: s.status === 'working' || s.status === 'needs_you', lastActivityAt: s.at }, now);
        if (!flagged) continue;
        add({
          id: `chat-no-pr:${s.id}`, rule: 'chat-no-pr', projectId: project.id, projectName: project.name, title: s.title, detail: C.detail.chatNoPr(key, recap.files.count),
          ticketKey: key, at: s.at, open: { kind: 'chat', projectId: project.id, sessionId: s.id, label: C.openChat },
        });
      } catch (err) { this.d.log(`sync check: chat ${s.id} failed`, err); }
    }
    return looked;
  }

  /** The ticket key a chat was tagged with (IDX-726 `jira:chat:<id>` rows), read from the settings table. */
  private taggedKeys(): Map<string, string> {
    const out = new Map<string, string>();
    try {
      const rows = this.d.db.prepare('SELECT key, value FROM settings WHERE key LIKE ?').all(`${JIRA_LINKS.chatKeyPrefix}%`) as Array<{ key: string; value: string }>;
      for (const r of rows) {
        try { const v = JSON.parse(r.value) as { key?: unknown }; if (typeof v.key === 'string') out.set(r.key.slice(JIRA_LINKS.chatKeyPrefix.length), v.key); } catch { /* an unreadable row is no tag */ }
      }
    } catch (err) { this.d.log('sync check: chat tags read failed', err); }
    return out;
  }

  /** Rule 3: only with the Jira connector configured; read-only GETs, a few at a time, stopping at the first failure that would repeat. */
  private async jiraRule(merged: Array<{ project: Project; base: string | null; commits: SyncCommit[] }>, notes: SyncNote[], add: (f: SyncFinding) => void): Promise<void> {
    const jira = this.d.jira;
    if (merged.every((m) => m.commits.length === 0)) return;
    if (!jira || !jira.status().configured) { notes.push({ code: 'jira-off', text: C.notes.jiraOff }); return; }
    // The same key can sit in two projects; the first (newest) place that merged it is where the line opens.
    const wanted = new Map<string, { project: Project; base: string | null; commit: SyncCommit }>();
    for (const m of merged) for (const k of mergedKeys(m.commits)) { const was = wanted.get(k.key); if (!was || was.commit.at < k.commit.at) wanted.set(k.key, { project: m.project, base: m.base, commit: k.commit }); }
    const keys = [...wanted.keys()].slice(0, SYNC_CHECK.maxJiraLookups);
    const reasons = JIRA_LINKS.copy.reasons;
    let stop: string | null = null;
    const next = [...keys];
    const worker = async (): Promise<void> => {
      for (let key = next.shift(); key !== undefined && stop === null; key = next.shift()) {
        const w = wanted.get(key)!;
        try {
          const st = await jira.issueStatus(key, w.project.id);
          if (st.done) continue;
          add({
            id: `merged-not-done:${key}`, rule: 'merged-not-done', projectId: w.project.id, projectName: w.project.name, title: w.commit.subject, detail: C.detail.notDone(key, st.status),
            ticketKey: key, at: w.commit.at, open: { kind: 'url', url: st.url, label: C.openTicket },
          });
        } catch (err) {
          const why = err instanceof Error ? err.message : '';
          if (why === reasons.notFound) continue; // a key that is not a ticket (a look-alike) says nothing about drift
          stop = why || reasons.other;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SYNC_CHECK.jiraConcurrency, keys.length) }, worker));
    if (stop !== null) notes.push({ code: 'jira-failed', text: C.notes.jiraFailed(stop) });
  }
}
