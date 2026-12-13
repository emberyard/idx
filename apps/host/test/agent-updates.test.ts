import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { AGENT_UPDATES } from '@idx/protocol/config';
import { migrations } from '../src/db/database.js';
import { AgentUpdatesUndoParams } from '@idx/protocol/schemas';
import { AgentUpdatesService, compareVersions, installMethodOf, lastLine, parseVersion, type BackupFs, type Runner } from '../src/agent-updates/agent-updates-service.js';

describe('migration v59 (IDX-1113)', () => {
  it('adds agent_updates and nothing else', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 58; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[58]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['agent_updates']);
    db.close();
  });
});

describe('version helpers', () => {
  it('reads a version from a CLI line and compares numerically', () => {
    expect(parseVersion('2.1.322 (Claude Code)')).toBe('2.1.322');
    expect(parseVersion('opencode v1.19.6')).toBe('1.19.6');
    expect(parseVersion('no number')).toBeUndefined();
    expect(compareVersions('0.70.0', '0.68.0')).toBeGreaterThan(0);
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });
  it('tells how an agent was installed from where it really lives', () => {
    expect(installMethodOf('/Users/a/.nvm/versions/node/v22/lib/node_modules/@google/gemini-cli/bundle/gemini.js')).toBe('npm');
    expect(installMethodOf('/opt/homebrew/Caskroom/claude-code/2.1/claude')).toBe('brew');
    expect(installMethodOf('/usr/bin/claude')).toBe('system');
    expect(installMethodOf('/Users/a/.grok/bin/grok')).toBe('own');
  });
  it('cuts a command output to one plain line', () => {
    expect(lastLine('a\n\u001b[31mnpm ERR! EACCES permission denied\u001b[0m\n')).toBe('npm ERR! EACCES permission denied');
    expect(lastLine('x'.repeat(200))!.length).toBe(AGENT_UPDATES.reasonChars - 2);
    expect(lastLine('  \n')).toBeUndefined();
  });
});

/** A fake Mac: which agents exist at which version, what the vendors say is newest, and what each update command does. Nothing real runs. */
function world(over: { files?: BackupFs; installed?: Record<string, string>; newest?: Record<string, string>; busy?: string[]; onUpdate?: (file: string, args: readonly string[], installed: Record<string, string>) => { code: number | null; stderr?: string; timedOut?: boolean; error?: string } } = {}) {
  const installed: Record<string, string> = { claude: '2.1.322', gemini: '0.68.0', opencode: '1.19.6', grok: '1.0.92', ...(over.installed ?? {}) };
  const newest: Record<string, string> = { claude: '2.1.322', gemini: '0.70.0', opencode: '1.19.6', grok: '1.0.92', codex: '0.171.0', ...(over.newest ?? {}) };
  const dirOf: Record<string, string> = { claude: '/h/.local/bin', gemini: '/h/.nvm/bin', opencode: '/h/.opencode/bin', grok: '/h/.grok/bin', codex: '/h/.npm-global/bin' };
  const calls: string[] = [];
  const run: Runner = async (file, args) => {
    calls.push([file, ...args].join(' '));
    const id = Object.keys(dirOf).find((k) => file === `${dirOf[k]}/${k}`);
    if (args[0] === '--version' && id && installed[id]) return { code: 0, stdout: `${id} ${installed[id]}\n`, stderr: '', timedOut: false };
    if (id === 'grok' && args.join(' ') === 'update --check --json') return { code: 0, stdout: JSON.stringify({ currentVersion: installed.grok, latestVersion: newest.grok, updateAvailable: newest.grok !== installed.grok }), stderr: '', timedOut: false };
    const r = over.onUpdate?.(file, args, installed) ?? { code: 0 };
    return { code: r.code, stdout: '', stderr: r.stderr ?? '', timedOut: r.timedOut ?? false, ...(r.error ? { error: r.error } : {}) };
  };
  const fetchText = async (url: string): Promise<string | undefined> => {
    if (url.includes('claude-code-releases')) return `${newest.claude}\n`;
    const pkg = url.includes('gemini') ? 'gemini' : url.includes('codex') ? 'codex' : url.includes('opencode') ? 'opencode' : undefined;
    return pkg ? JSON.stringify({ version: newest[pkg] }) : undefined;
  };
  const io = {
    isExecutable: async (p: string) => Object.entries(dirOf).some(([k, d]) => p === `${d}/${k}` && (installed[k] !== undefined)),
    listDir: async () => [] as string[],
    loginShellPath: async () => ({ path: Object.values(dirOf).join(':'), timedOut: false }),
  };
  const db = new Database(':memory:');
  for (const m of migrations) db.exec(m);
  const changes: number[] = [];
  const svc = new AgentUpdatesService({
    db: db as never, now: () => 1_000, log: () => undefined, changed: (s) => changes.push(s.done), home: '/h', env: { SHELL: '/bin/zsh' }, io, run, fetchText,
    realpath: async (p) => (p.includes('/gemini') ? '/h/.nvm/lib/node_modules/@google/gemini-cli/bundle/gemini.js' : p),
    writable: async () => true, claudeChannel: async () => 'latest', schedule: false,
    busy: () => new Set(over.busy ?? []), backupDir: '/b', ...(over.files ? { files: over.files } : {}),
  });
  const settle = async () => { for (let i = 0; i < 50 && svc.state().running; i++) await new Promise((r) => setTimeout(r, 5)); };
  return { svc, db, installed, calls, settle, changes };
}

describe('AgentUpdatesService (IDX-1113)', () => {
  it('lists only the agents that are behind, from the installed and the newest version', async () => {
    const w = world();
    const s = await w.svc.get();
    expect(s.rows.map((r) => [r.id, r.installed, r.available, r.mode])).toEqual([['gemini', '0.68.0', '0.70.0', 'auto']]);
    expect(s.rows[0]!.command).toBe(AGENT_UPDATES.commands.geminiNpm);
    expect(s.running).toBe(false);
    // reading versions never ran an update
    expect(w.calls.some((c) => / (update|upgrade|install) /.test(` ${c} `) && !c.includes('--check'))).toBe(false);
  });

  it('asks Grok itself (update --check) and runs the vendor command for Claude and OpenCode', async () => {
    const w = world({ installed: { claude: '2.1.300', opencode: '1.19.0', grok: '1.0.80' }, newest: { claude: '2.1.322', grok: '1.0.92' } });
    const s = await w.svc.get();
    expect(s.rows.map((r) => `${r.id}:${r.command}`)).toEqual(['claude:claude update', 'gemini:npm install -g @google/gemini-cli@latest', 'opencode:opencode upgrade', 'grok:grok update']);
  });

  it('updates each agent one after the other, reads the version again and keeps a history line', async () => {
    const w = world({ onUpdate: (file, _args, installed) => { if (file.endsWith('/npm')) installed.gemini = '0.70.0'; return { code: 0 }; } });
    await w.svc.get();
    const started = await w.svc.run();
    expect(started.running).toBe(true);
    expect(started.total).toBe(1);
    await w.settle();
    const s = w.svc.state();
    expect(s.rows[0]).toMatchObject({ id: 'gemini', status: 'updated', installed: '0.70.0' });
    expect(s).toMatchObject({ running: false, done: 1, total: 1 });
    expect(w.calls).toContain('/h/.nvm/bin/npm install -g @google/gemini-cli@latest');
    expect(w.svc.history()[0]).toMatchObject({ agent: 'gemini', kind: 'updated', from: '0.68.0', to: '0.70.0' });
  });

  it('counts an update that did not change the version as failed, and says why in plain words', async () => {
    const w = world();
    await w.svc.get(); await w.svc.run(); await w.settle();
    expect(w.svc.state().rows[0]).toMatchObject({ status: 'failed', error: AGENT_UPDATES.failed.sameVersion });
    expect(w.svc.history()[0]).toMatchObject({ kind: 'failed' });
  });

  it('shows the last line of the error when a command fails, and a timeout in words', async () => {
    const w = world({ onUpdate: () => ({ code: 1, stderr: 'warn\nnpm ERR! network offline\n' }) });
    await w.svc.get(); await w.svc.run(); await w.settle();
    expect(w.svc.state().rows[0]!.error).toBe('npm ERR! network offline');
    const t = world({ onUpdate: () => ({ code: null, timedOut: true }) });
    await t.svc.get(); await t.svc.run(); await t.settle();
    expect(t.svc.state().rows[0]!.error).toBe(AGENT_UPDATES.failed.timedOut);
  });

  it('retries a failed agent and the second run can succeed', async () => {
    let fail = true;
    const w = world({ onUpdate: (file, _a, installed) => { if (fail) return { code: 1, stderr: 'boom' }; if (file.endsWith('/npm')) installed.gemini = '0.70.0'; return { code: 0 }; } });
    await w.svc.get(); await w.svc.run(); await w.settle();
    expect(w.svc.state().rows[0]!.status).toBe('failed');
    fail = false;
    await w.svc.run({ ids: ['gemini'] }); await w.settle();
    expect(w.svc.state().rows[0]).toMatchObject({ status: 'updated' });
  });

  it('never runs an install it cannot write to: it shows the command instead (no password prompts)', async () => {
    const w = world();
    const svc = new AgentUpdatesService({ db: w.db as never, now: () => 1, log: () => undefined, changed: () => undefined, home: '/h', env: { SHELL: '/bin/zsh' }, schedule: false, writable: async () => false,
      io: { isExecutable: async (p) => p === '/h/.nvm/bin/gemini', listDir: async () => [], loginShellPath: async () => ({ path: '/h/.nvm/bin', timedOut: false }) },
      run: async (file, args) => ({ code: 0, stdout: args[0] === '--version' ? 'gemini 0.68.0' : '', stderr: '', timedOut: false, ...(file ? {} : {}) }),
      fetchText: async () => JSON.stringify({ version: '0.70.0' }), realpath: async () => '/usr/lib/node_modules/@google/gemini-cli/bundle/gemini.js', claudeChannel: async () => 'latest' });
    const s = await svc.get();
    expect(s.rows[0]).toMatchObject({ mode: 'manual', why: AGENT_UPDATES.why.needsPassword });
    await svc.run();
    expect(svc.state().running).toBe(false);
  });

  /** An in-memory file system that records every mode asked for; `links` maps a path to where its real path leads. */
  function memFs(mem: Map<string, string>, links: Record<string, string> = {}) {
    const modes = new Map<string, number>(); const restored: string[][] = [];
    const files: BackupFs = {
      mkdir: async (d, m) => { modes.set(d, m); }, copy: async (a, b, m) => { const t = mem.get(a); if (t === undefined) throw new Error('no such file'); mem.set(b, t); modes.set(b, m); },
      write: async (p, t, m) => { mem.set(p, t); modes.set(p, m); }, read: async (p) => mem.get(p), exists: async (p) => mem.has(p),
      list: async (d) => [...new Set([...mem.keys()].filter((k) => k.startsWith(`${d}/`)).map((k) => k.slice(d.length + 1).split('/')[0]!))],
      realpath: async (p) => links[p] ?? p,
      restore: async (a, b) => { restored.push([a, b]); mem.set(b, mem.get(a)!); },
    };
    return { files, modes, restored };
  }
  const upgradeTo2 = (mem: Map<string, string>) => (file: string, args: readonly string[], installed: Record<string, string>) => { if (args.join(' ') === 'upgrade --major') { installed.opencode = '2.5.1'; mem.set('/h/.opencode/bin/opencode', 'BIN-2.5.1'); } return { code: 0 }; };

  it('IDX-1706: a new major OpenCode is offered with one click, marked, and runs upgrade --major after copying the program and settings aside', async () => {
    const mem = new Map<string, string>([['/h/.opencode/bin/opencode', 'BIN-1.19.6'], ['/h/.config/opencode/opencode.json', '{"a":1}']]);
    const { files, modes, restored } = memFs(mem);
    const w = world({ installed: { opencode: '1.19.6' }, newest: { opencode: '2.5.1' }, files, onUpdate: upgradeTo2(mem) });
    const s = await w.svc.get();
    expect(s.rows.find((r) => r.id === 'opencode')).toMatchObject({ mode: 'auto', major: true, command: AGENT_UPDATES.commands.opencodeMajor });
    await w.svc.run({ ids: ['opencode'] }); await w.settle();
    const row = w.svc.state().rows.find((r) => r.id === 'opencode')!;
    expect(row).toMatchObject({ status: 'updated', installed: '2.5.1', undoable: true });
    expect(w.calls).toContain('/h/.opencode/bin/opencode upgrade --major');
    const backups = [...mem.keys()].filter((k) => k.startsWith('/b/opencode/'));
    const program = backups.find((k) => k.endsWith('/program'))!;
    expect(mem.get(program)).toBe('BIN-1.19.6');
    const config = backups.find((k) => k.endsWith('opencode.json'))!;
    expect(mem.has(config)).toBe(true);
    // Private copies: folders 0700, the program 0700, settings and the manifest 0600.
    expect(modes.get('/b/opencode')).toBe(0o700);
    expect(modes.get(program.replace('/program', ''))).toBe(0o700);
    expect(modes.get(program)).toBe(0o700);
    expect(modes.get(config)).toBe(0o600);
    expect(modes.get(backups.find((k) => k.endsWith('manifest.json'))!)).toBe(0o600);
    // Undo puts the old program back onto the agent's own file and proves it.
    w.installed.opencode = '1.19.6';
    const after = await w.svc.undo('opencode');
    expect(restored).toEqual([[program, '/h/.opencode/bin/opencode']]);
    expect(mem.get('/h/.opencode/bin/opencode')).toBe('BIN-1.19.6');
    expect(after.rows.find((r) => r.id === 'opencode')).toMatchObject({ installed: '1.19.6', major: true });
    expect(backups.every((k) => mem.has(k))).toBe(true); // backups are never deleted
  });

  it('IDX-1706: when the old program cannot be copied aside, nothing is run', async () => {
    const files: BackupFs = { ...memFs(new Map()).files, copy: async () => { throw new Error('disk full'); } };
    const w = world({ installed: { opencode: '1.19.6' }, newest: { opencode: '2.5.1' }, files });
    await w.svc.get(); await w.svc.run({ ids: ['opencode'] }); await w.settle();
    expect(w.svc.state().rows.find((r) => r.id === 'opencode')).toMatchObject({ status: 'failed', error: AGENT_UPDATES.major.backupFailed });
    expect(w.calls.some((c) => c.includes('upgrade'))).toBe(false);
  });

  it('IDX-1706 security: an id that is not a known agent is refused (no path traversal), by the schema and by the service', async () => {
    expect(AgentUpdatesUndoParams.safeParse({ id: '../../etc' }).success).toBe(false);
    expect(AgentUpdatesUndoParams.safeParse({ id: 'opencode' }).success).toBe(true);
    const mem = new Map<string, string>([['/h/.opencode/bin/opencode', 'BIN-1.19.6']]);
    const { files, restored, modes } = memFs(mem);
    const w = world({ installed: { opencode: '1.19.6' }, newest: { opencode: '2.5.1' }, files });
    await w.svc.get();
    const out = await w.svc.undo('../../etc');
    expect(restored).toEqual([]);
    expect(modes.size).toBe(0); // nothing was created
    expect(out.rows.some((r) => r.error?.includes(AGENT_UPDATES.major.unknownAgent))).toBe(false); // no row for it
  });

  it('IDX-1706 security: a backup folder that leads outside the backup root is refused: nothing is copied and nothing is run', async () => {
    const mem = new Map<string, string>([['/h/.opencode/bin/opencode', 'BIN-1.19.6']]);
    const { files } = memFs(mem, { '/b/opencode': '/somewhere/else' });
    const w = world({ installed: { opencode: '1.19.6' }, newest: { opencode: '2.5.1' }, files, onUpdate: upgradeTo2(mem) });
    await w.svc.get(); await w.svc.run({ ids: ['opencode'] }); await w.settle();
    expect(w.svc.state().rows.find((r) => r.id === 'opencode')).toMatchObject({ status: 'failed', error: AGENT_UPDATES.major.backupFailed });
    expect([...mem.keys()].filter((k) => k.includes('/program'))).toEqual([]);
    expect(w.calls.some((c) => c.includes('upgrade'))).toBe(false);
  });

  it('IDX-1706 security: a manifest is only information: Undo never restores from or onto a path it names, and runs --version only on the found program', async () => {
    const mem = new Map<string, string>([
      ['/h/.opencode/bin/opencode', 'BIN-2.5.1'],
      ['/b/opencode/5/program', 'GOOD-OLD'],
      ['/b/opencode/5/manifest.json', JSON.stringify({ agent: 'opencode', at: 5, version: '1.19.6', configs: [], target: '/usr/bin/evil', binary: '/tmp/evil', file: '/tmp/evil' })],
      ['/tmp/evil', 'EVIL'],
    ]);
    const { files, restored } = memFs(mem);
    const w = world({ installed: { opencode: '1.19.6' }, newest: { opencode: '2.5.1' }, files });
    await w.svc.get();
    await w.svc.undo('opencode');
    expect(restored).toEqual([['/b/opencode/5/program', '/h/.opencode/bin/opencode']]);
    expect(w.calls.filter((c) => c.includes('evil'))).toEqual([]);
    expect(mem.get('/usr/bin/evil')).toBeUndefined();
  });

  it('IDX-1706 security: with no discovered program Undo fails with a clear reason and restores nothing', async () => {
    const mem = new Map<string, string>([['/b/opencode/5/program', 'OLD'], ['/b/opencode/5/manifest.json', '{}']]);
    const { files, restored } = memFs(mem);
    const w = world({ installed: { opencode: '' }, newest: { opencode: '2.5.1' }, files });
    const out = await w.svc.undo('opencode');
    expect(restored).toEqual([]);
    expect(out.rows).toEqual([]); // nothing found, no row to mark
  });

  it('waits for a chat that uses an agent whose files are replaced in place', async () => {
    const w = world({ busy: ['gemini'] });
    await w.svc.get(); await w.svc.run(); await w.settle();
    expect(w.svc.state().rows[0]).toMatchObject({ status: 'blocked', error: AGENT_UPDATES.why.chatWorking });
    expect(w.calls.some((c) => c.endsWith('install -g @google/gemini-cli@latest'))).toBe(false);
  });

  it('says nothing is behind when every agent is current, and an unreachable vendor page hides the agent', async () => {
    const w = world({ newest: { gemini: '0.68.0' } });
    expect((await w.svc.get()).rows).toEqual([]);
    const off = new AgentUpdatesService({ db: w.db as never, now: () => 1, log: () => undefined, changed: () => undefined, home: '/h', env: { SHELL: '/bin/zsh' }, schedule: false, writable: async () => true,
      io: { isExecutable: async (p) => p === '/h/.nvm/bin/gemini', listDir: async () => [], loginShellPath: async () => ({ path: '/h/.nvm/bin', timedOut: false }) },
      run: async () => ({ code: 0, stdout: 'gemini 0.68.0', stderr: '', timedOut: false }), fetchText: async () => undefined, realpath: async (p) => p, claudeChannel: async () => 'latest' });
    expect((await off.get()).rows).toEqual([]);
  });
});

describe('AgentUpdatesService running versions (IDX-1567)', () => {
  it('keeps the version it read, so a chat started on it can be told it is behind after an update', async () => {
    const w = world({ onUpdate: (file, _args, installed) => { if (file.endsWith('/npm')) installed.gemini = '0.70.0'; return { code: 0 }; } });
    expect(w.svc.installedVersion('gemini')).toBeUndefined();
    await w.svc.get();
    expect(w.svc.installedVersion('gemini')).toBe('0.68.0');
    const started = { version: '0.68.0', at: 2_000 };
    expect(w.svc.runningVersion('gemini', started)).toEqual({ started: '0.68.0', newer: null });
    await w.svc.run({ ids: ['gemini'] });
    await w.settle();
    expect(w.svc.installedVersion('gemini')).toBe('0.70.0');
    expect(w.svc.runningVersion('gemini', { version: '0.68.0', at: 500 })).toEqual({ started: '0.68.0', newer: '0.70.0' });
  });

  it('says nothing for an agent switched off', async () => {
    const off = new AgentUpdatesService({ db: {} as never, now: () => 1, log: () => undefined, changed: () => undefined, schedule: false, off: () => true });
    expect(off.runningVersion('gemini', { version: '0.68.0', at: 1 })).toEqual({ started: null, newer: null });
  });
});
