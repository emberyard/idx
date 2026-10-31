import { afterEach, describe, expect, it } from 'vitest';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { LABS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { LabsService } from '../src/labs/labs-service.js';
import { LinksService, type RunGh } from '../src/links/links-service.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => { env?.cleanup(); });

const SITE = 'https://team.example.net';
const TOKEN = 'ATATT-secret-token-9f3a';
const AUTH = `Basic ${Buffer.from(`me@example.com:${TOKEN}`).toString('base64')}`;
const ADF = { type: 'doc', version: 1, content: [
  { type: 'paragraph', content: [{ type: 'text', text: 'Make the thing ' }, { type: 'text', text: 'work', marks: [{ type: 'strong' }] }] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'second' }] }] }] },
] };

/** A Jira that rejects every wrong shape: method, path, query, header, redirect mode. */
function fakeJira(opts: { status?: number; body?: unknown; throws?: Error } = {}) {
  const seen: string[] = [];
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; redirect: string; signal: AbortSignal }) => {
    seen.push(url);
    if (init.method !== 'GET') throw new Error(`fake Jira: ${init.method} is not allowed`);
    if (init.redirect !== 'manual') throw new Error('fake Jira: a redirect must never be followed');
    if (!(init.signal instanceof AbortSignal)) throw new Error('fake Jira: no timeout');
    if (init.headers.Authorization !== AUTH) return { status: 401, json: async () => ({}) };
    if (!url.startsWith(`${SITE}/rest/api/3/issue/`)) throw new Error(`fake Jira: unexpected url ${url}`);
    if (opts.throws) throw opts.throws;
    const m = /^https:\/\/team\.example\.net\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]+-[0-9]+)\?fields=(?:summary,description|status)$/.exec(url);
    if (!m) throw new Error(`fake Jira: bad issue url ${url}`);
    const statusOnly = url.endsWith('fields=status');
    return { status: opts.status ?? 200, json: async () => opts.body ?? (statusOnly ? { key: m[1], fields: { status: { name: 'In Review', statusCategory: { key: 'indeterminate' } } } } : { key: m[1], fields: { summary: 'Fix the login', description: ADF } }) };
  };
  return { fetch, seen };
}

/** A gh that only answers the exact `pr view --json <fields>` call, in the chat's folder. */
function fakeGh(answer: string | Error, cwd = '/work/repo') {
  const calls: Array<{ cwd: string; args: readonly string[] }> = [];
  const run: RunGh = async (c, args) => {
    calls.push({ cwd: c, args });
    if (c !== cwd) throw new Error(`fake gh: wrong folder ${c}`);
    if (args.join(' ') !== `pr view --json ${JIRA_LINKS.gh.fields}`) throw new Error(`fake gh: unexpected args ${args.join(' ')}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { run, calls };
}

function make(o: { state?: 'on' | 'off' | 'limited'; projects?: string[]; jira?: ReturnType<typeof fakeJira>; gh?: ReturnType<typeof fakeGh>; unlocked?: boolean } = {}) {
  env = makeTestEnv();
  const labs = new LabsService({ db: env.deps.db, log: () => undefined, features: LABS.features });
  labs.set({ id: JIRA_LINKS.labId, state: o.state ?? 'on', ...(o.projects ? { projects: o.projects } : {}) });
  const secrets = new SecretStore(env.deps);
  if (o.unlocked !== false) secrets.provide({ key: Buffer.alloc(32, 7), state: 'keychain', fresh: true });
  const jira = o.jira ?? fakeJira();
  const gh = o.gh ?? fakeGh('{}');
  const svc = new LinksService({
    db: env.deps.db, now: env.deps.now, log: () => undefined, labs, secrets,
    session: (id) => (id === 's1' ? { projectId: 'p1', cwd: '/work/repo' } : undefined),
    fetch: jira.fetch, runGh: gh.run,
  });
  return { svc, secrets, labs, jira, gh };
}

describe('Jira (IDX-726)', () => {
  it('ships Limited, in the registry', () => {
    expect(LABS.features.find((f) => f.id === JIRA_LINKS.labId)).toMatchObject({ ships: 'limited', name: 'Jira and PR beside the chat' });
  });

  it('saves the site and email, seals the token and never returns it', async () => {
    const { svc, secrets } = make();
    const st = await svc.save({ site: `${SITE}/jira/anything?x=1`, email: 'me@example.com', token: TOKEN });
    expect(st).toMatchObject({ enabled: true, configured: true, site: SITE, email: 'me@example.com', tokenHint: '••••9f3a' });
    expect(JSON.stringify(st)).not.toContain(TOKEN);
    const stored = (env.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(JIRA_LINKS.settingsKey) as { value: string }).value;
    expect(stored).not.toContain(TOKEN);
    const blobs = env.deps.db.prepare('SELECT ciphertext FROM secrets').all() as Array<{ ciphertext: Buffer }>;
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.ciphertext.toString('utf8')).not.toContain(TOKEN);
    expect(secrets.read(JSON.parse(stored).ref)).toBe(TOKEN);
  });

  it('IDX-520: issueStatus is the same read-only GET with fields=status, trusts the status category not the name, and honours the switch', async () => {
    const jira = fakeJira();
    const { svc, labs } = make({ jira });
    await svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    expect(await svc.issueStatus('IDX-5')).toEqual({ key: 'IDX-5', status: 'In Review', done: false, url: `${SITE}/browse/IDX-5` });
    expect(jira.seen.at(-1)).toBe(`${SITE}/rest/api/3/issue/IDX-5?fields=status`);
    const done = make({ jira: fakeJira({ body: { fields: { status: { name: 'Shipped (custom)', statusCategory: { key: 'done' } } } } }) });
    await done.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    expect(await done.svc.issueStatus('IDX-5')).toMatchObject({ status: 'Shipped (custom)', done: true });
    const odd = make({ jira: fakeJira({ body: { fields: {} } }) });
    await odd.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await expect(odd.svc.issueStatus('IDX-5')).rejects.toThrow(JIRA_LINKS.copy.reasons.other);
    await expect(svc.issueStatus('idx-5')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    labs.set({ id: JIRA_LINKS.labId, state: 'off' });
    await expect(svc.issueStatus('IDX-5')).rejects.toThrow(JIRA_LINKS.copy.reasons.off);
  });

  it('refuses a non-https site, a bad email and a missing token', async () => {
    const { svc } = make();
    await expect(svc.save({ site: 'http://team.example.net', email: 'me@example.com', token: TOKEN })).rejects.toThrow(JIRA_LINKS.copy.badSite);
    await expect(svc.save({ site: 'https://user:pw@team.example.net', email: 'me@example.com', token: TOKEN })).rejects.toThrow(JIRA_LINKS.copy.badSite);
    await expect(svc.save({ site: SITE, email: 'nope', token: TOKEN })).rejects.toThrow(JIRA_LINKS.copy.badEmail);
    await expect(svc.save({ site: SITE, email: 'me@example.com' })).rejects.toThrow(JIRA_LINKS.copy.badToken);
  });

  it('changing the site keeps the sealed token; a new token replaces (and removes) the old one; clear removes both', async () => {
    const { svc } = make();
    await svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await svc.save({ site: 'https://other.example.net', email: 'me@example.com' });
    expect(svc.status()).toMatchObject({ site: 'https://other.example.net', configured: true });
    await svc.save({ site: SITE, email: 'me@example.com', token: 'second-token-1234' });
    expect((env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(1);
    expect(svc.clear()).toMatchObject({ configured: false, site: null });
    expect((env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(0);
  });

  it('loads an issue with one read-only GET, converts the ADF description and sends the token only as the sign-in header', async () => {
    const jira = fakeJira();
    const { svc } = make({ jira });
    await svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    const issue = await svc.issue('IDX-123');
    expect(issue).toEqual({ key: 'IDX-123', summary: 'Fix the login', description: 'Make the thing work\n- first\n- second', url: `${SITE}/browse/IDX-123` });
    expect(jira.seen).toEqual([`${SITE}/rest/api/3/issue/IDX-123?fields=summary,description`]);
    expect(jira.seen.join()).not.toContain(TOKEN);
  });

  it('says why in plain words: not connected, bad key, wrong sign-in, missing ticket, redirect, timeout, unreachable, locked', async () => {
    const bare = make();
    await expect(bare.svc.issue('IDX-1')).rejects.toThrow(JIRA_LINKS.copy.reasons.notConnected);
    await expect(bare.svc.issue('idx-1')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    await expect(bare.svc.issue('IDX-1/../../x')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    env.cleanup();
    for (const [status, why] of [[401, 'auth'], [404, 'notFound'], [302, 'redirect'], [500, 'other']] as const) {
      const { svc } = make({ jira: fakeJira({ status }) });
      await svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
      await expect(svc.issue('IDX-9')).rejects.toThrow(JIRA_LINKS.copy.reasons[why]);
      env.cleanup();
    }
    const slow = make({ jira: fakeJira({ throws: Object.assign(new Error('x'), { name: 'TimeoutError' }) }) });
    await slow.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await expect(slow.svc.issue('IDX-9')).rejects.toThrow(JIRA_LINKS.copy.reasons.timeout);
    env.cleanup();
    const down = make({ jira: fakeJira({ throws: new Error('ECONNREFUSED') }) });
    await down.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await expect(down.svc.issue('IDX-9')).rejects.toThrow(JIRA_LINKS.copy.reasons.site);
    env.cleanup();
    const wrong = make();
    await wrong.svc.save({ site: SITE, email: 'me@example.com', token: 'a-different-token' });
    await expect(wrong.svc.issue('IDX-9')).rejects.toThrow(JIRA_LINKS.copy.reasons.auth);
  });

  it('Off never calls Jira or gh; Limited follows the chosen projects', async () => {
    const off = make({ state: 'off' });
    await off.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN }); // IDX\'s own database only
    await expect(off.svc.issue('IDX-1')).rejects.toThrow(JIRA_LINKS.copy.reasons.off);
    expect(off.svc.status().enabled).toBe(false);
    expect(await off.svc.prStatus('s1')).toBeNull();
    expect(off.jira.seen).toEqual([]);
    expect(off.gh.calls).toEqual([]);
    env.cleanup();
    const lim = make({ state: 'limited', projects: ['p2'] });
    await lim.svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await expect(lim.svc.issue('IDX-1', 'p1')).rejects.toThrow(JIRA_LINKS.copy.reasons.off);
    await expect(lim.svc.issue('IDX-1')).rejects.toThrow(JIRA_LINKS.copy.reasons.off);
    await expect(lim.svc.issue('IDX-1', 'p2')).resolves.toMatchObject({ key: 'IDX-1' });
    expect(() => lim.svc.tag('s1', 'IDX-1')).toThrow(JIRA_LINKS.copy.reasons.off);
  });

  it('tags a chat with its key (kept, with the title when it was just loaded) and reads it back with the browser link', async () => {
    const { svc } = make();
    await svc.save({ site: SITE, email: 'me@example.com', token: TOKEN });
    await svc.issue('IDX-123');
    expect(svc.tag('s1', 'IDX-123')).toEqual({ key: 'IDX-123', url: `${SITE}/browse/IDX-123`, summary: 'Fix the login' });
    expect(svc.chat('s1')).toEqual({ key: 'IDX-123', url: `${SITE}/browse/IDX-123`, summary: 'Fix the login' });
    expect(svc.chat('nope')).toBeNull();
    expect(() => svc.tag('s1', 'not a key')).toThrow();
    expect(() => svc.tag('gone', 'IDX-1')).toThrow();
  });
});

describe('PR beside the chat (IDX-627)', () => {
  const view = (o: Record<string, unknown> = {}) => JSON.stringify({ number: 42, state: 'OPEN', isDraft: false, url: 'https://github.com/o/r/pull/42', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }], ...o });

  it('runs gh pr view in the chat\'s folder and maps the answer; checks are cached', async () => {
    const gh = fakeGh(view());
    const { svc } = make({ gh });
    expect(await svc.prStatus('s1')).toEqual({ number: 42, state: 'OPEN', checks: 'passing', draft: false, url: 'https://github.com/o/r/pull/42' });
    await svc.prStatus('s1');
    expect(gh.calls).toHaveLength(1);
    env.tick(JIRA_LINKS.gh.cacheMs + 1);
    await svc.prStatus('s1');
    expect(gh.calls).toHaveLength(2);
  });

  it('reads a failing and a running rollup', async () => {
    const a = make({ gh: fakeGh(view({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'FAILURE' }, { status: 'IN_PROGRESS', conclusion: '' }] })) });
    expect((await a.svc.prStatus('s1'))?.checks).toBe('failing');
    env.cleanup();
    const b = make({ gh: fakeGh(view({ statusCheckRollup: [{ state: 'PENDING' }] })) });
    expect((await b.svc.prStatus('s1'))?.checks).toBe('pending');
  });

  it('shows nothing when gh is missing, signed out, finds no PR, times out, or answers nonsense', async () => {
    for (const answer of [Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }), new Error('gh auth login required'), new Error('no pull requests found for branch'), '', 'not json', '{"number":"x"}', view({ state: 'WEIRD' })]) {
      const { svc } = make({ gh: fakeGh(answer) });
      expect(await svc.prStatus('s1')).toBeNull();
      env.cleanup();
    }
    const { svc } = make();
    expect(await svc.prStatus('gone')).toBeNull();
  });
});
