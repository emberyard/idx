import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { afterEach, describe, expect, it } from 'vitest';
import { ToolboxService } from '../src/toolbox/toolbox-service.js';
import { QuietFiles } from '../src/trust/quiet-files.js';

const fixture = fileURLToPath(new URL('../src/toolbox/fixture-server.mjs', import.meta.url));
let root: string;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function rig() {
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
    sessions: { get: (id) => ({ id, kind: id.startsWith('g') ? 'grok' : 'claude', projectId: 'p' }) },
  });
  return { home, data, box, quiet, sealed };
}

describe('toolbox catalogue', () => {
  it('imports a server without changing the agent file or storing the key in plain text', () => {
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
    expect(row?.agents.find((a) => a.id === 'claude')?.on).toBe(true);
    expect(row?.agents.find((a) => a.id === 'grok')?.on).toBe(false);
    expect(row?.allAgents).toBe(false);
  });

  it('a local fixture connects and answers ping, and a Codex preview has no key value', async () => {
    const { home, data, box } = rig();
    const added = await box.add({ kind: 'server', name: 'ping', about: 'pong', scope: 'user', command: process.execPath, args: [fixture], env: { TOKEN: 'supersecret-value' } });
    const server = added.servers[0]!;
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
});
