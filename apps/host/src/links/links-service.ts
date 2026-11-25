import { execFile } from 'node:child_process';
import { gitReadEnv } from '../git/safe-git.js';
import { JIRA_LINKS, type JiraFailure } from '@idx/protocol/config-jira';
import { adfToText, checksOf, isTicketKey, jiraBrowseUrl, normalizeJiraSite } from '@idx/protocol/jira-links';
import { SECRETS } from '@idx/protocol/config';
import type { ChatTicket, JiraIssue, JiraStatus, PrInfo } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { conflict, invalid } from '../errors.js';

/** `gh pr view` in a folder: stdout, or a throw for anything that is not a clean answer. Injected so tests never run a real gh. */
export type RunGh = (cwd: string, args: readonly string[]) => Promise<string>;
type Fetch = (url: string, init: { method: 'GET'; headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

interface Stored { site: string; email: string; ref: string | null }

const defaultRunGh: RunGh = async (cwd, args) => {
  // IDX-1411: gh starts git in this folder, so it gets the same guarded environment (the folder's own programs never run).
  // Never prompt, page or update-check; the person's own sign-in is whatever gh already has (read through gh, never by IDX).
  const env = await gitReadEnv(cwd, { ...process.env, GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1' });
  if (env === null) throw new Error('gh was not started: this folder\'s git configuration could not be checked');
  return new Promise<string>((resolve, reject) => {
    execFile(JIRA_LINKS.gh.binary, [...args], {
      cwd, timeout: JIRA_LINKS.gh.timeoutMs, maxBuffer: JIRA_LINKS.gh.maxBufferBytes, windowsHide: true, env,
    }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
};

const mask = (v: string): string => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');

/**
 * IDX-726 / IDX-627 (Labs `integrations.jira-pr`): Jira and the chat's pull request, read-only.
 *
 * Jira: the site and email are in the host `settings` row `jira:config`; the API token is sealed in the secret store and only its ref is
 * stored. The token is read for one GET of `/rest/api/3/issue/{key}` to the saved site (no redirect is followed, so it can never be
 * handed to another host), and is never logged or returned. A chat's ticket key is the settings row `jira:chat:<session id>`.
 * Pull request: `gh pr view --json ...` in the chat's folder; any failure (no gh, not signed in, no PR, timeout) is `null`, shown as nothing.
 * Off (the Labs switch) means no request and no process; saving or clearing credentials is IDX's own database only, so it still works.
 */
export class LinksService {
  private readonly summaries = new Map<string, string>();
  private readonly pr = new Map<string, { at: number; value: PrInfo | null }>();
  private readonly prInFlight = new Map<string, Promise<PrInfo | null>>();

  constructor(private readonly deps: {
    db: Db;
    now: () => number;
    log: (m: string, e?: unknown) => void;
    labs: Pick<LabsService, 'allows' | 'state'>;
    secrets: Pick<SecretStore, 'put' | 'read' | 'remove' | 'hint' | 'whenUnlocked'>;
    /** The chat's project and folder (`SessionService.cwdFor`); undefined when the chat is gone. */
    session: (id: string) => { projectId: string; cwd: string } | undefined;
    fetch?: Fetch | undefined;
    runGh?: RunGh | undefined;
  }) {}

  // ---- Jira connection ----------------------------------------------------------------------------------------------

  status(): JiraStatus {
    const c = this.stored();
    return {
      enabled: this.deps.labs.state(JIRA_LINKS.labId) !== 'off',
      configured: c !== null && c.ref !== null,
      site: c?.site ?? null, email: c?.email ?? null,
      tokenHint: c?.ref ? this.deps.secrets.hint(c.ref) ?? null : null,
    };
  }

  async save(p: { site: string; email: string; token?: string | undefined }): Promise<JiraStatus> {
    const site = normalizeJiraSite(p.site);
    if (!site) throw invalid(JIRA_LINKS.copy.badSite);
    const email = p.email.trim();
    if (email === '' || email.length > JIRA_LINKS.maxEmailChars || !/^[^\s@]+@[^\s@]+$/.test(email)) throw invalid(JIRA_LINKS.copy.badEmail);
    const token = p.token?.trim() ?? '';
    const current = this.stored();
    if (token === '' && !current?.ref) throw invalid(JIRA_LINKS.copy.badToken);
    if (token.length > JIRA_LINKS.maxTokenChars) throw invalid(JIRA_LINKS.copy.badToken);
    let ref = current?.ref ?? null;
    if (token !== '') {
      try { await this.deps.secrets.whenUnlocked(SECRETS.saveWaitMs); } catch (e) { throw conflict(e instanceof Error ? e.message : JIRA_LINKS.copy.locked); }
      const old = ref;
      ref = this.deps.secrets.put(token, mask(token));
      if (old) this.deps.secrets.remove(old);
    }
    this.write({ site, email, ref });
    return this.status();
  }

  clear(): JiraStatus {
    const c = this.stored();
    if (c?.ref) this.deps.secrets.remove(c.ref);
    this.deps.db.prepare('DELETE FROM settings WHERE key = ?').run(JIRA_LINKS.settingsKey);
    return this.status();
  }

  /** One read-only GET. Throws a plain-words error (`JIRA_LINKS.copy.reasons`); the token is in no message. */
  async issue(key: string, projectId?: string | null): Promise<JiraIssue> {
    const { body, site } = await this.getIssue(key, projectId, JIRA_LINKS.fields);
    const b = (body ?? {}) as { key?: unknown; fields?: { summary?: unknown; description?: unknown } };
    const summary = typeof b.fields?.summary === 'string' ? b.fields.summary : '';
    if (summary === '') throw this.fail('other');
    this.summaries.set(key, summary.slice(0, JIRA_LINKS.maxSummaryChars));
    return { key, summary, description: adfToText(b.fields?.description), url: jiraBrowseUrl(site, key) };
  }

  /**
   * IDX-520 (Sync check): the status of one ticket, from the same read-only GET path with `fields=status` only. `done` is Jira's own
   * status category (`done`), never a status name. Same switch, same token handling and same plain-words errors as `issue`.
   */
  async issueStatus(key: string, projectId?: string | null): Promise<{ key: string; status: string; done: boolean; url: string }> {
    const { body, site } = await this.getIssue(key, projectId, JIRA_LINKS.statusFields);
    const st = ((body ?? {}) as { fields?: { status?: { name?: unknown; statusCategory?: { key?: unknown } } } }).fields?.status;
    const name = typeof st?.name === 'string' ? st.name : '';
    const category = typeof st?.statusCategory?.key === 'string' ? st.statusCategory.key : '';
    if (name === '' || category === '') throw this.fail('other');
    return { key, status: name.slice(0, JIRA_LINKS.maxSummaryChars), done: category === JIRA_LINKS.doneCategory, url: jiraBrowseUrl(site, key) };
  }

  /** The one read-only GET of `/rest/api/3/issue/{key}` for `fields`; the token is read for this request only and never leaves it. */
  private async getIssue(key: string, projectId: string | null | undefined, fields: string): Promise<{ body: unknown; site: string }> {
    if (!isTicketKey(key)) throw invalid(`${key.slice(0, JIRA_LINKS.keyEchoChars)} is not a ticket key (like PROJECT-123)`);
    if (!this.deps.labs.allows(JIRA_LINKS.labId, { projectId: projectId ?? null })) throw this.fail('off');
    const c = this.stored();
    if (!c || !c.ref) throw this.fail('notConnected');
    try { await this.deps.secrets.whenUnlocked(SECRETS.unlockWaitMs); } catch { throw this.fail('locked'); }
    let token: string;
    try { token = this.deps.secrets.read(c.ref); } catch { throw this.fail('locked'); }
    const doFetch = this.deps.fetch ?? ((url, init) => fetch(url, init));
    const url = `${c.site}/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields}`;
    let res: Awaited<ReturnType<Fetch>>;
    try {
      res = await doFetch(url, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(JIRA_LINKS.fetchTimeoutMs),
        headers: { Authorization: `Basic ${Buffer.from(`${c.email}:${token}`, 'utf8').toString('base64')}`, Accept: 'application/json' },
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      this.deps.log(`jira.issue ${key}: ${timedOut ? 'timeout' : 'network error'}`);
      throw this.fail(timedOut ? 'timeout' : 'site');
    }
    const H = JIRA_LINKS.http;
    if (res.status === H.unauthorized || res.status === H.forbidden) throw this.fail('auth');
    if (res.status === H.notFound) throw this.fail('notFound');
    if (res.status >= H.redirect && res.status < H.badRequest) throw this.fail('redirect');
    if (res.status < H.ok || res.status >= H.redirect) { this.deps.log(`jira.issue ${key}: status ${res.status}`); throw this.fail('other'); }
    let body: unknown;
    try { body = await res.json(); } catch { throw this.fail('other'); }
    return { body, site: c.site };
  }

  // ---- A chat's ticket ----------------------------------------------------------------------------------------------

  tag(sessionId: string, key: string): ChatTicket {
    if (!isTicketKey(key)) throw invalid(`${key.slice(0, JIRA_LINKS.keyEchoChars)} is not a ticket key (like PROJECT-123)`);
    const s = this.deps.session(sessionId);
    if (!s) throw invalid(`Unknown chat: ${sessionId}`);
    if (!this.deps.labs.allows(JIRA_LINKS.labId, { projectId: s.projectId })) throw this.fail('off');
    const summary = this.summaries.get(key) ?? null;
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`${JIRA_LINKS.chatKeyPrefix}${sessionId}`, JSON.stringify({ key, summary }));
    return this.ticketOf(sessionId)!;
  }

  /** The chat's ticket, or null (no tag, or the switch is Off for this chat's project: the chip simply is not shown). */
  chat(sessionId: string): ChatTicket | null {
    const s = this.deps.session(sessionId);
    if (!s || !this.deps.labs.allows(JIRA_LINKS.labId, { projectId: s.projectId })) return null;
    return this.ticketOf(sessionId);
  }

  // ---- The chat's pull request --------------------------------------------------------------------------------------

  async prStatus(sessionId: string): Promise<PrInfo | null> {
    const s = this.deps.session(sessionId);
    if (!s || !this.deps.labs.allows(JIRA_LINKS.labId, { projectId: s.projectId })) return null;
    const cached = this.pr.get(sessionId);
    if (cached && this.deps.now() - cached.at < JIRA_LINKS.gh.cacheMs) return cached.value;
    const running = this.prInFlight.get(sessionId);
    if (running) return running;
    const p = this.readPr(s.cwd).then((value) => { this.pr.set(sessionId, { at: this.deps.now(), value }); return value; })
      .finally(() => { this.prInFlight.delete(sessionId); });
    this.prInFlight.set(sessionId, p);
    return p;
  }

  private async readPr(cwd: string): Promise<PrInfo | null> {
    let out: string;
    try { out = await (this.deps.runGh ?? defaultRunGh)(cwd, ['pr', 'view', '--json', JIRA_LINKS.gh.fields]); } catch { return null; } // no gh, signed out, no PR, no network: show nothing
    try {
      const j = JSON.parse(out) as { number?: unknown; state?: unknown; statusCheckRollup?: unknown; url?: unknown; isDraft?: unknown };
      if (typeof j.number !== 'number' || !Number.isInteger(j.number) || j.number < 1) return null;
      if (j.state !== 'OPEN' && j.state !== 'MERGED' && j.state !== 'CLOSED') return null;
      const url = typeof j.url === 'string' && /^https:\/\//.test(j.url) ? j.url : null;
      return { number: j.number, state: j.state, checks: checksOf(j.statusCheckRollup), draft: j.isDraft === true, url };
    } catch { return null; }
  }

  // ---- helpers ------------------------------------------------------------------------------------------------------

  private fail(why: JiraFailure): Error { return conflict(JIRA_LINKS.copy.reasons[why]); }

  private ticketOf(sessionId: string): ChatTicket | null {
    const r = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(`${JIRA_LINKS.chatKeyPrefix}${sessionId}`) as { value: string } | undefined;
    if (!r) return null;
    try {
      const v = JSON.parse(r.value) as { key?: unknown; summary?: unknown };
      if (typeof v.key !== 'string' || !isTicketKey(v.key)) return null;
      const site = this.stored()?.site ?? null;
      return { key: v.key, url: site ? jiraBrowseUrl(site, v.key) : null, summary: typeof v.summary === 'string' ? v.summary : null };
    } catch { return null; }
  }

  private stored(): Stored | null {
    const r = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(JIRA_LINKS.settingsKey) as { value: string } | undefined;
    if (!r) return null;
    try {
      const v = JSON.parse(r.value) as Partial<Stored>;
      if (typeof v.site !== 'string' || typeof v.email !== 'string') return null;
      return { site: v.site, email: v.email, ref: typeof v.ref === 'string' ? v.ref : null };
    } catch { this.deps.log('ignoring unreadable jira:config row'); return null; }
  }

  private write(c: Stored): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(JIRA_LINKS.settingsKey, JSON.stringify(c));
  }
}
