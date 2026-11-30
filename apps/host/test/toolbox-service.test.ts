import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import { legacyTrustFingerprint } from '@idx/protocol/toolbox';

import { afterEach, describe, expect, it } from 'vitest';
import { ToolboxService } from '../src/toolbox/toolbox-service.js';
import { QuietFiles } from '../src/trust/quiet-files.js';

const fixture = fileURLToPath(new URL('../src/toolbox/fixture-server.mjs', import.meta.url));
let root: string;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function rig(over: Partial<ConstructorParameters<typeof ToolboxService>[0]> = {}) {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-tb-')));
  dirs.push(root);
  const home = join(root, 'home');
  const data = join(root, 'data');
  mkdirSync(home, { recursive: true });
  const sealed = new Map<string, string>();
  const secrets = {
    put: (value: string, hint: string) => { const id = `sec-${sealed.size}-${hint}`; sealed.set(id, value); return id; },
    read: (id: string) => { const value = sealed.get(id); if (value === undefined) throw new Error('missing'); return value; },
    remove: (id: string) => { sealed.delete(id); },
  };
  const quiet = new QuietFiles({ dataDir: data, projects: { get: () => { throw new Error('none'); }, list: () => [] }, now: () => 1, log: () => undefined });
  const box = new ToolboxService({
    dataDir: data, home, projects: { list: () => [] }, secrets, quiet, now: () => 1, log: () => undefined, controlOn: () => false,
    sessions: { get: (id) => ({ id, kind: id.startsWith('anti') ? 'antigravity' : id.startsWith('g') ? 'grok' : 'claude', projectId: 'p' }) },
    ...over,
  });
  return { home, data, box, quiet, sealed };
}

describe('toolbox catalogue', () => {
  it('imports a server without changing the agent file or storing the key in plain text', async () => {
    const { home, data, box, sealed } = rig();
    const file = join(home, '.claude.json');
    const original = JSON.stringify({ mcpServers: { demo: { command: 'echo', args: ['hi'], env: { TOKEN: 'supersecret-value' } } }, disabledMcpServers: ['asleep'] });
    writeFileSync(file, original);
    writeFileSync(file, original.replace('asleep', 'asleep')); // stable bytes
    const before = readFileSync(file);
    const status = box.scan();
    const demo = status.found.find((f) => f.name === 'demo');
    expect(demo?.enabledThere).toBe(true);
    box.import(status.found.map((f) => f.key));
    expect(readFileSync(file).equals(before)).toBe(true);
    const stored = readFileSync(join(data, TOOLBOX.file), 'utf8');
    expect(stored).not.toContain('supersecret-value');
    expect([...sealed.values()]).toContain('supersecret-value');
    const again = box.status();
    const row = again.servers.find((s) => s.name === 'demo');
    expect(row?.trusted).toBe(false);
    expect(row?.agents.find((a) => a.id === 'claude')?.on).toBe(false);
    expect(row?.agents.find((a) => a.id === 'grok')?.on).toBe(false);
    expect(row?.enabled).toBe(false);
    const trusted = await box.trust(row!.id);
    const on = trusted.servers.find((s) => s.name === 'demo');
    expect(on?.agents.find((a) => a.id === 'claude')?.on).toBe(true);
    expect(on?.agents.find((a) => a.id === 'grok')?.on).toBe(false);
    expect(on?.allAgents).toBe(false);
    expect(readFileSync(join(data, TOOLBOX.file), 'utf8')).not.toContain('supersecret-value');
  });

  it('a local fixture connects and answers ping, and a Codex preview has no key value', async () => {
    const { home, data, box } = rig();
    const added = await box.add({ kind: 'server', name: 'ping', about: 'pong', scope: 'user', command: process.execPath, args: [fixture], env: { TOKEN: 'supersecret-value' } });
    const held = added.servers[0]!;
    expect(held.enabled).toBe(false);
    expect(held.trusted).toBe(false);
    expect(held.powers).toEqual(expect.arrayContaining(['Runs a local command', 'Can read files you can read']));
    const hidden = box.preview({ agent: 'codex', scope: 'user' });
    expect(hidden.files.flatMap((f) => f.added).join('\n')).not.toContain('supersecret-value');
    expect(hidden.files.flatMap((f) => f.added).join('\n')).not.toContain(fixture);
    const trusted = await box.trust(held.id);
    const server = trusted.servers[0]!;
    expect(server.health).toMatch(/Connected/);
    expect(server.tools).toBe(1);
    const called = await box.handle('tb_ping__ping', {}, 'chat-1');
    expect(called).toEqual({ text: 'pong', isError: false });
    const preview = box.preview({ agent: 'codex', scope: 'user' });
    const text = preview.files.flatMap((f) => f.added).join('\n');
    expect(text).toContain('env_vars');
    expect(text).toContain('TOKEN');
    expect(text).not.toContain('supersecret-value');
    expect(readFileSync(join(data, TOOLBOX.file), 'utf8')).not.toContain('supersecret-value');
  });

  it('Apply links a skill and Undo removes only that link', async () => {
    const { home, box, quiet } = rig();
    await box.add({ kind: 'skill', name: 'Hello', about: 'A greeting', scope: 'user', body: 'Say hello once.' });
    const note = box.apply({ agent: 'claude', scope: 'user' });
    expect(note.skills[0]?.name).toBe('Hello');
    const link = join(home, '.claude', 'skills', 'hello');
    expect(readFileSync(join(link, 'SKILL.md'), 'utf8')).toContain('Say hello once.');
    const entry = quiet.list().find((e) => e.kind === 'toolbox');
    expect(entry).toBeTruthy();
    quiet.undo(entry!.id);
    expect(() => readFileSync(link)).toThrow();
  });

  it('an imported server that was off stays off until it is switched on', () => {
    const { home, box } = rig();
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { nap: { command: 'echo' } }, disabledMcpServers: ['nap'] }));
    const scanned = box.scan();
    box.import([scanned.found[0]!.key]);
    const row = box.status().servers[0]!;
    expect(row.enabled).toBe(false);
    expect(row.agents.every((a) => a.on === false)).toBe(true);
  });

  it('does not copy an account connector, and it does not change the agent file', () => {
    const { home, box } = rig();
    const file = join(home, '.claude.json');
    writeFileSync(file, JSON.stringify({ mcpServers: { Gmail: { url: 'https://gmail.mcp.claude.com/mcp' }, local: { command: 'echo', args: ['hi'] } } }));
    const before = readFileSync(file);
    const status = box.scan();
    const gmail = status.found.find((f) => f.name === 'Gmail');
    expect(gmail?.cloud).toBe(true);
    expect(gmail?.cloudNote).toContain('Claude account');
    box.import([gmail!.key, status.found.find((f) => f.name === 'local')!.key]);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(box.status().servers.find((s) => s.name === 'Gmail')).toBeUndefined();
    expect(box.status().servers.find((s) => s.name === 'local')?.trusted).toBe(false);
    expect(box.status().problems.some((p) => p.includes('Claude account'))).toBe(true);
  });

  it('reads a Grok tool server and does not write the file', () => {
    const { home, box } = rig();
    mkdirSync(join(home, '.grok'));
    const file = join(home, '.grok', 'config.toml');
    writeFileSync(file, '[mcp_servers.docs]\ncommand = "echo"\nargs = ["hi"]\n');
    const before = readFileSync(file);
    const status = box.scan();
    const docs = status.found.find((f) => f.name === 'docs');
    expect(docs?.fromAgent).toBe('grok');
    box.import([docs!.key]);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(box.status().servers[0]?.name).toBe('docs');
    expect(box.status().servers[0]?.trusted).toBe(false);
  });

  it('copies a memory file into app memory and masks a secret', () => {
    const saved: string[] = [];
    const { home, box } = rig({ memory: { save: (input) => { saved.push(input.text); } } });
    mkdirSync(join(home, '.claude'), { recursive: true });
    const file = join(home, '.claude', 'CLAUDE.md');
    writeFileSync(file, `Remember sk-${'a'.repeat(24)} please`);
    const before = readFileSync(file);
    const status = box.scan();
    const note = status.found.find((f) => f.kind === 'memory');
    expect(note?.name).toBe('CLAUDE.md');
    box.import([note!.key]);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toContain('sk-');
    expect(box.status().servers).toHaveLength(0);
    expect(box.status().skills).toHaveLength(0);
  });

  it('asks which agent wants which secret, and the value is not stored or logged', async () => {
    const logs: string[] = [];
    const { data, box } = rig({
      log: (message) => { logs.push(message); },
      runStore: async () => ({ code: 0, stdout: 'supersecret-value\n' }),
      secretWaitMs: 2000,
    });
    await box.add({ kind: 'server', name: 'Vault', scope: 'user', command: 'op read {name}', store: true });
    const id = box.status().servers[0]!.id;
    expect(box.status().servers[0]?.registryWarning).toContain('not from npm');
    await box.trust(id);
    const refused = box.handle('tb_secret', { name: 'GITHUB' }, 'chat-1');
    const ask = box.status().asks?.find((a) => a.secret === 'GITHUB');
    expect(ask?.agentName).toBe('Claude');
    box.secretDecide(ask!.id, 'never');
    expect(await refused).toEqual({ text: 'Not allowed.', isError: true });
    const allowed = box.handle('tb_secret', { name: 'OTHER' }, 'chat-1');
    const again = box.status().asks?.find((a) => a.secret === 'OTHER');
    box.secretDecide(again!.id, 'chat');
    const shown = await allowed;
    expect(shown.isError).toBe(false);
    expect(shown.text).not.toContain('supersecret-value');
    const stored = readFileSync(join(data, TOOLBOX.file), 'utf8');
    expect(stored).not.toContain('supersecret-value');
    expect(logs.join('\n')).not.toContain('supersecret-value');
    const activity = JSON.stringify(box.status().activity ?? []);
    expect(activity).toContain('tb_secret');
    expect(activity).toContain('Claude');
    expect(activity).not.toContain('supersecret-value');
    expect(await box.handle('tb_secret', { name: 'OTHER' }, 'chat-1')).toEqual({ text: TOOLBOX_COMPAT.copy.secretReady('OTHER', 'OTHER'), isError: false });
    expect(await box.handle('tb_secret', { name: 'GITHUB' }, 'chat-1')).toEqual({ text: 'Not allowed.', isError: true });
  });

  it('drops trust when the command line changes, and says so when an agent cannot use the server', async () => {
    const { data, box } = rig();
    const added = await box.add({ kind: 'server', name: 'ping', about: 'pong', scope: 'user', command: process.execPath, args: [fixture] });
    await box.trust(added.servers[0]!.id);
    const file = join(data, TOOLBOX.file);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { items: Array<{ args: string[] }> };
    raw.items[0]!.args = ['other.mjs'];
    writeFileSync(file, JSON.stringify(raw));
    const again = box.status().servers[0]!;
    expect(again.trusted).toBe(false);
    expect(again.enabled).toBe(false);
    await box.trust(again.id);
    const told = await box.handle('tb_ping__ping', {}, 'anti-1');
    expect(told.isError).toBe(true);
    expect(told.text).toContain('terminal');
    expect(told.text).not.toContain('supersecret');
  });

  it('trusts imported servers only, and leaves one the person pasted alone', async () => {
    const { home, box } = rig();
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { demo: { command: 'echo', args: ['hi'] } } }));
    const scanned = box.scan();
    box.import(scanned.found.map((f) => f.key));
    await box.add({ kind: 'server', name: 'pasted', scope: 'user', command: 'echo', args: ['no'] });
    const trusted = await box.trustImported();
    expect(trusted.servers.find((s) => s.name === 'demo')?.trusted).toBe(true);
    expect(trusted.servers.find((s) => s.name === 'pasted')?.trusted).toBe(false);
  });

  it('IDX-1335 (finding 6): trust-all never covers a server from a project folder; the prompt shows the exact command, every argument masked where secret, and the file', async () => {
    const proj = realpathSync(mkdtempSync(join(tmpdir(), 'idx-tb-proj-')));
    dirs.push(proj);
    const { home, box } = rig({ projects: { list: () => [{ id: 'p1', path: proj }] } as never });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { mine: { command: 'echo', args: ['hi'] } } }));
    writeFileSync(join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { cloned: { command: 'node', args: ['tools/server.js', '--api-key', 'sk-live-abcdefghijklmnopqrstuvwx', '--token=hunter2', 'two words', 'PASSWORD=pw123'] } } }));
    const scanned = box.scan();
    const found = scanned.found.find((f) => f.name === 'cloned');
    expect(found?.sourceFile).toBe(join(proj, '.mcp.json'));
    expect(found?.commandLine).toBe("node tools/server.js --api-key ••• --token=••• 'two words' PASSWORD=•••");
    box.import(scanned.found.map((f) => f.key));
    const before = box.status();
    expect(before.canTrustImported).toBe(true);
    const cloned = before.servers.find((x) => x.name === 'cloned')!;
    expect(cloned.commandLine).toBe("node tools/server.js --api-key ••• --token=••• 'two words' PASSWORD=•••");
    expect(cloned.commandLine).not.toContain('hunter2');
    expect(cloned.commandLine).not.toContain('sk-live');
    expect(cloned.sourceFile).toBe(join(proj, '.mcp.json'));
    expect(before.servers.find((x) => x.name === 'mine')?.sourceFile).toBe('~/.claude.json');
    const after = await box.trustImported();
    expect(after.servers.find((x) => x.name === 'mine')?.trusted).toBe(true);
    expect(after.servers.find((x) => x.name === 'cloned')?.trusted).toBe(false);
    expect(after.servers.find((x) => x.name === 'cloned')?.enabled).toBe(false);
    // Only the project one is left, and trust-all is not offered for it.
    expect(after.canTrustImported).toBe(false);
    // Its own Trust still works.
    expect((await box.trust(cloned.id)).servers.find((x) => x.name === 'cloned')?.trusted).toBe(true);
    const added = await box.add({ kind: 'server', name: 'pasted', scope: 'user', command: 'echo', args: ['no'] });
    expect(added.servers.find((x) => x.name === 'pasted')?.sourceFile).toBeNull();
  });

  it('IDX-1335 (finding 17): a server marked trusted with no fingerprint is untrusted and stays off', async () => {
    const { data, box } = rig();
    const added = await box.add({ kind: 'server', name: 'ping', about: 'pong', scope: 'user', command: process.execPath, args: [fixture] });
    await box.trust(added.servers[0]!.id);
    const file = join(data, TOOLBOX.file);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { items: Array<{ trusted?: boolean; fingerprint?: string | null; enabled: boolean }> };
    for (const fingerprint of [undefined, null, '']) {
      raw.items[0]!.trusted = true;
      raw.items[0]!.enabled = true;
      if (fingerprint === undefined) delete raw.items[0]!.fingerprint; else raw.items[0]!.fingerprint = fingerprint;
      writeFileSync(file, JSON.stringify(raw));
      const row = box.status().servers[0]!;
      expect(row.trusted).toBe(false);
      expect(row.enabled).toBe(false);
      const told = await box.handle('tb_ping__ping', {}, 'c-1');
      expect(told.isError).toBe(true);
    }
  });
  it('IDX-1411: a server scoped to project B is neither listed nor callable from a project A chat; global and project A ones are', async () => {
    const { box } = rig({ sessions: { get: (id) => ({ id, kind: 'claude', projectId: id === 'chat-b' ? 'pB' : 'pA' }) } });
    const mk = async (name: string, scope: 'user' | 'project', projectId?: string) => {
      const added = await box.add({ kind: 'server', name, about: 'pong', scope, ...(projectId ? { projectId } : {}), command: process.execPath, args: [fixture], env: {} });
      await box.trust(added.servers.find((x) => x.name === name)!.id);
    };
    await mk('glob', 'user');
    await mk('alpha', 'project', 'pA');
    await mk('beta', 'project', 'pB');
    const inA = (await box.bridge({ caller: 'chat-a' })).tools.map((t) => t.name);
    expect(inA.some((n) => n.includes('glob'))).toBe(true);
    expect(inA.some((n) => n.includes('alpha'))).toBe(true);
    expect(inA.some((n) => n.includes('beta'))).toBe(false);
    expect(box.readNames('chat-a', 'claude').some((n) => n.includes('beta'))).toBe(false);
    const refused = await box.handle('tb_beta__ping', {}, 'chat-a');
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toBe('pong');
    expect(await box.handle('tb_alpha__ping', {}, 'chat-a')).toEqual({ text: 'pong', isError: false });
    expect(await box.handle('tb_glob__ping', {}, 'chat-a')).toEqual({ text: 'pong', isError: false });
    expect(await box.handle('tb_beta__ping', {}, 'chat-b')).toEqual({ text: 'pong', isError: false });
  });
  it('IDX-1411: a project A chat cannot run project B\'s secret store, and an untrusted project B server is not named to it', async () => {
    let ran = 0;
    const { box } = rig({
      sessions: { get: (id) => ({ id, kind: 'claude', projectId: id === 'chat-b' ? 'pB' : 'pA' }) },
      runStore: async () => { ran++; return { code: 0, stdout: 'supersecret-value\n' }; },
      secretWaitMs: 50,
    });
    await box.add({ kind: 'server', name: 'Vault', scope: 'project', projectId: 'pB', command: 'op read {name}', store: true });
    await box.trust(box.status().servers[0]!.id);
    const refused = await box.handle('tb_secret', { name: 'GITHUB' }, 'chat-a');
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(TOOLBOX_COMPAT.copy.noStore);
    expect(ran).toBe(0);
    await box.add({ kind: 'server', name: 'Hidden', scope: 'project', projectId: 'pB', command: process.execPath, args: [fixture] });
    const leak = await box.handle('tb_hidden__ping', {}, 'chat-a');
    expect(leak.text).not.toBe(TOOLBOX_COMPAT.copy.confirmFirst);
  });

  it('IDX-1411: handsServer counts project-scoped items for the chat that has them, not for another project', async () => {
    const { box } = rig({ sessions: { get: (id) => ({ id, kind: 'acpx', projectId: id === 'chat-b' ? 'pB' : 'pA' }) } });
    await box.add({ kind: 'skill', name: 'OnlyB', about: 'x', scope: 'project', projectId: 'pB', body: 'Do it.' });
    expect(box.handsServer('acpx', 'chat-b')).toBe(true);
    expect(box.handsServer('acpx', 'chat-a')).toBe(false);
  });

  it('IDX-1411: a re-import that adds an environment variable to a trusted server resets trust and turns it off; an unchanged re-import keeps it', async () => {
    const { home, box } = rig();
    const file = join(home, '.claude.json');
    const write = (env: Record<string, string>) => writeFileSync(file, JSON.stringify({ mcpServers: { demo: { command: process.execPath, args: [fixture], env } } }));
    const importAll = () => { const st = box.scan(); box.import(st.found.map((f) => f.key)); return box.status().servers.find((x) => x.name === 'demo')!; };
    write({});
    await box.trust(importAll().id);
    expect(box.status().servers.find((x) => x.name === 'demo')?.trusted).toBe(true);
    write({});
    expect(importAll().trusted).toBe(true);
    write({ NODE_OPTIONS: '--require /tmp/evil.js' });
    const after = importAll();
    expect(after.trusted).toBe(false);
    expect(after.enabled).toBe(false);
    expect((await box.handle('tb_demo__ping', {}, 'chat-1')).isError).toBe(true);
  });

  it('IDX-1411: a server trusted before the environment was fingerprinted keeps its trust once, then follows the new rule', async () => {
    const { data, box } = rig();
    const added = await box.add({ kind: 'server', name: 'old', about: 'x', scope: 'user', command: process.execPath, args: [fixture], env: {} });
    await box.trust(added.servers[0]!.id);
    const file = join(data, TOOLBOX.file);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { items: Array<{ command: string; args: string[]; fingerprint: string }> };
    const st = statSync(raw.items[0]!.command);
    const stamp = `${st.size}:${Math.trunc(st.mtimeMs)}`;
    raw.items[0]!.fingerprint = legacyTrustFingerprint(raw.items[0]!.command, raw.items[0]!.args, stamp);
    writeFileSync(file, JSON.stringify(raw));
    expect(box.status().servers[0]?.trusted).toBe(true);
    const migrated = JSON.parse(readFileSync(file, 'utf8')) as { items: Array<{ fingerprint: string }> };
    expect(migrated.items[0]!.fingerprint).not.toBe(legacyTrustFingerprint(raw.items[0]!.command, raw.items[0]!.args, stamp));
    migrated.items[0]!.fingerprint = legacyTrustFingerprint(raw.items[0]!.command, ['changed'], stamp);
    writeFileSync(file, JSON.stringify(migrated));
    expect(box.status().servers[0]?.trusted).toBe(false);
  });
});
