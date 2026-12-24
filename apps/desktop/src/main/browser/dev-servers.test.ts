import { describe, expect, it, vi } from 'vitest';
import { DEV_SERVER } from '@idx/protocol/config-desktop';
import { attribute, chatOf, DevServerScanner, processTree, stopDevServer, isInspectorPort, parseCwds, parseListeners, parseProcs, scanDevServers, type ScannerDeps, type StopDeps } from './dev-servers';

const PROJECT = '/Users/r/code/shop';
const PARENT = '/Users/r/code'; // a folder above the project: the claude-mem worker's cwd lived in one like it
const IDX = 2391;
const HOST = 2887;

// Shapes captured from a real `lsof -Fpn` / `ps` / `lsof -d cwd -Fn` on 13 Oct 2026.
const LSOF = [
  'p9201', 'n*:37701', // claude-mem viewer (bun worker-service.cjs --daemon), prints "View @ http://localhost:37701" from a SessionStart hook
  'p4100', 'n127.0.0.1:5173', 'n[::1]:5173', // vite from the project terminal
  'p4300', 'n*:5432', // postgres, started in the project folder but not HTTP
  `p${HOST}`, 'n127.0.0.1:51748', // the IDX host
  'p3651', 'n127.0.0.1:27017', // unrelated mongod
  'p4500', 'n*:8080', // a server started from /tmp by a script whose parent shell is in the project
].join('\n');
const PS = [
  `    1     0 /sbin/launchd`,
  ` ${IDX}     1 /Applications/IDX Dev.app/Contents/MacOS/IDX Dev`,
  ` ${HOST}  ${IDX} IDX Dev Helper host`,
  ` 4000  ${HOST} /bin/zsh -il`,
  ` 4050  4000 node /Users/r/code/shop/node_modules/.bin/pnpm dev`,
  ` 4100  4050 node /Users/r/code/shop/node_modules/.bin/vite`,
  ` 4300     1 /opt/homebrew/opt/postgresql/bin/postgres -D data`,
  ` 4450  4000 bash ./serve.sh`,
  ` 4500  4450 python3 -m http.server 8080`,
  ` 7619  2507 /Users/r/.nvm/versions/node/v22/bin/node /Users/r/.claude/plugins/cache/thedotmack/claude-mem/13.12.4/scripts/mcp-server.cjs`,
  ` 9201  7619 /opt/homebrew/bin/bun /Users/r/.claude/plugins/cache/thedotmack/claude-mem/13.12.4/scripts/worker-service.cjs --daemon`,
  ` 3651     1 mongod`,
].join('\n');
const CWDS = new Map<number, string>([
  [9201, PARENT], [7619, PARENT], [4100, PROJECT], [4050, PROJECT], [4000, PROJECT], [4300, PROJECT],
  [4450, PROJECT], [4500, '/tmp'], [3651, '/'],
]);

describe('parsers', () => {
  it('reads lsof listeners (one per pid+port), ps rows and cwds', () => {
    expect(parseListeners(LSOF)).toContainEqual({ pid: 4100, port: 5173 });
    expect(parseListeners(LSOF).filter((l) => l.port === 5173)).toHaveLength(1);
    expect(parseProcs(PS).get(9201)).toEqual({ ppid: 7619, command: expect.stringContaining('claude-mem') });
    expect(parseCwds('p4100\nfcwd\nn/Users/r/code/shop\np9201\nfcwd\nn/a b/c')).toEqual(new Map([[4100, PROJECT], [9201, '/a b/c']]));
  });
});

describe('attribute (IDX-65)', () => {
  const base = { listeners: parseListeners(LSOF), procs: parseProcs(PS), cwds: CWDS, ignoreCommands: DEV_SERVER.ignoreCommands, ownPids: new Set([IDX, HOST]), maxAncestors: 4 };

  it('finds the project terminal\'s vite and the /tmp server whose parent shell is in the project', () => {
    const got = attribute({ ...base, projects: [{ id: 'shop', path: PROJECT }] });
    expect(got.map((c) => [c.projectId, c.port])).toEqual([['shop', 5173], ['shop', 5432], ['shop', 8080]]);
  });

  it('regression: the claude-mem viewer on :37701 is never a dev server, even when its folder is the project', () => {
    const got = attribute({ ...base, projects: [{ id: 'research', path: PARENT }] });
    expect(got.map((c) => c.port)).not.toContain(37701);
    // and without the ignore list it would have been (the rule is load-bearing)
    const naive = attribute({ ...base, ignoreCommands: [], projects: [{ id: 'research', path: PARENT }] });
    expect(naive.map((c) => c.port)).toContain(37701);
  });

  it('never claims IDX\'s own ports, unrelated servers, or a sibling folder with a shared prefix', () => {
    const got = attribute({ ...base, projects: [{ id: 'shop', path: PROJECT }, { id: 'shop2', path: `${PROJECT}-two` }] });
    expect(got.map((c) => c.port)).not.toContain(51748);
    expect(got.map((c) => c.port)).not.toContain(27017);
    expect(got.every((c) => c.projectId === 'shop')).toBe(true);
  });

  it('nested projects: the deepest folder wins', () => {
    const got = attribute({ ...base, projects: [{ id: 'outer', path: PARENT }, { id: 'shop', path: PROJECT }] });
    expect(got.find((c) => c.port === 5173)?.projectId).toBe('shop');
  });
});

describe('scanDevServers', () => {
  const deps = (over: Partial<ScannerDeps> = {}): ScannerDeps => ({
    exec: async (file, args) => {
      if (file === 'ps') return PS;
      if (args.includes('cwd')) {
        const pids = args[args.indexOf('-p') + 1]!.split(',').map(Number);
        return pids.flatMap((p) => (CWDS.has(p) ? [`p${p}`, 'fcwd', `n${CWDS.get(p)}`] : [])).join('\n');
      }
      return LSOF;
    },
    // postgres does not speak HTTP
    probe: async (port) => (port === 5432 ? null : 'http'),
    projects: () => [{ id: 'shop', path: PROJECT }],
    ownPids: () => new Set([IDX, HOST]),
    ignoreCommands: DEV_SERVER.ignoreCommands,
    maxAncestors: 4,
    emit: vi.fn(),
    ...over,
  });

  it('lists only HTTP-verified listeners of the project (printed banners never count)', async () => {
    const got = await scanDevServers(deps());
    expect(got.get('shop')).toEqual([
      { url: 'http://localhost:5173', port: 5173, pid: 4100, process: 'node' },
      { url: 'http://localhost:8080', port: 8080, pid: 4500, process: 'python3' },
    ]);
  });

  it('the scanner emits live: a server that stops disappears, one that starts appears', async () => {
    let lsof = LSOF;
    const emit = vi.fn();
    const s = new DevServerScanner(deps({ emit, exec: async (file, args) => (file === 'ps' ? PS : args.includes('cwd') ? `p4100\nfcwd\nn${PROJECT}\np4500\nfcwd\nn/tmp\np4450\nfcwd\nn${PROJECT}` : lsof) }), 1_000);
    await s.tick();
    expect(emit).toHaveBeenLastCalledWith('shop', expect.arrayContaining([expect.objectContaining({ port: 5173 })]));
    await s.tick();
    expect(emit).toHaveBeenCalledTimes(1); // unchanged: no event
    lsof = 'p4500\nn*:8080';
    await s.tick();
    expect(emit).toHaveBeenLastCalledWith('shop', [expect.objectContaining({ port: 8080 })]);
    expect(s.current('shop').map((x) => x.port)).toEqual([8080]);
  });

  it('a tick that arrives while a scan is running still refreshes when that scan finishes', async () => {
    let lsof = 'p4100\nn127.0.0.1:5173';
    let scans = 0;
    let release: () => void = () => {};
    const exec: ScannerDeps['exec'] = async (file, args) => {
      if (file === 'ps') return PS;
      if (args.includes('cwd')) return `p4100\nfcwd\nn${PROJECT}`;
      scans += 1;
      const snap = lsof;
      if (scans === 2) await new Promise<void>((resolve) => { release = resolve; });
      return snap;
    };
    const s = new DevServerScanner(deps({ exec }), 1_000);
    await s.tick();
    expect(s.current('shop').map((x) => x.port)).toEqual([5173]);
    const inflight = s.tick();
    await Promise.resolve();
    lsof = '';
    const overlapped = s.tick();
    release();
    await inflight;
    await overlapped;
    expect(scans).toBe(3);
    expect(s.current('shop')).toEqual([]);
  });
});

describe('verifier follow-ups (IDX-65)', () => {
  const base = { procs: parseProcs(PS), ignoreCommands: DEV_SERVER.ignoreCommands, ownPids: new Set([IDX, HOST]), maxAncestors: 4 };
  it('a project whose own folder is named claude-mem still has its servers', () => {
    const root = '/Users/r/code/claude-mem-app';
    const procs = new Map([[10, { ppid: 1, command: `node ${root}/node_modules/.bin/vite` }]]);
    const got = attribute({ ...base, procs, listeners: [{ pid: 10, port: 5173 }], cwds: new Map([[10, root]]), projects: [{ id: 'cm', path: root }] });
    expect(got.map((c) => c.port)).toEqual([5173]);
  });
  it('node --inspect ports are debugger endpoints, not dev servers', () => {
    expect(isInspectorPort('node --inspect=127.0.0.1:4571 server.js', 4571)).toBe(true);
    expect(isInspectorPort('node --inspect server.js', 9229)).toBe(true);
    expect(isInspectorPort('node --inspect=127.0.0.1:4571 server.js', 3000)).toBe(false);
    expect(isInspectorPort('node server.js', 9229)).toBe(false);
    const procs = new Map([[10, { ppid: 1, command: 'node --inspect=4571 server.js' }]]);
    const got = attribute({ ...base, procs, listeners: [{ pid: 10, port: 4571 }, { pid: 10, port: 3000 }], cwds: new Map([[10, PROJECT]]), projects: [{ id: 'shop', path: PROJECT }] });
    expect(got.map((c) => c.port)).toEqual([3000]);
  });
  it('HTTPS-only dev servers are listed with an https URL; a known server is not probed again', async () => {
    const probe = vi.fn(async (port: number) => (port === 8080 ? 'https' as const : port === 5432 ? null : 'http' as const));
    const d: ScannerDeps = {
      exec: async (file, args) => (file === 'ps' ? PS : args.includes('cwd') ? [...CWDS].flatMap(([p, c]) => [`p${p}`, 'fcwd', `n${c}`]).join('\n') : LSOF),
      probe, projects: () => [{ id: 'shop', path: PROJECT }], ownPids: () => new Set([IDX, HOST]),
      ignoreCommands: DEV_SERVER.ignoreCommands, maxAncestors: 4, emit: vi.fn(),
    };
    const first = await scanDevServers(d);
    expect(first.get('shop')!.find((s) => s.port === 8080)!.url).toBe('https://localhost:8080');
    const known = new Map(first.get('shop')!.map((s) => [`shop:${s.port}:${s.pid}`, s]));
    probe.mockClear();
    const again = await scanDevServers(d, known);
    expect(probe).toHaveBeenCalledTimes(1); // only postgres, never verified
    expect(again.get('shop')).toEqual(first.get('shop'));
  });
});

describe('IDX-735: which chat started a server, left-running flag, Stop', () => {
  // A chat CLI (5000, a process-group leader the host tracks) → its shell → pnpm → vite listening on 5173.
  const row = (pid: number, ppid: number, cmd: string) => ` ${pid} ${ppid} ${cmd}`;
  const psOf = (viteParent: number) => [
    row(1, 0, '/sbin/launchd'), row(IDX, 1, 'IDX'), row(HOST, IDX, 'host'), row(5000, HOST, 'claude'),
    row(5010, 5000, '/bin/zsh -c pnpm dev'), row(5015, 5010, 'node pnpm dev'), row(5020, viteParent, `node ${PROJECT}/node_modules/.bin/vite`),
  ].join('\n');
  it('chatOf: the first ancestor that is a live chat leader; IDX itself ends the walk', () => {
    const procs = parseProcs(psOf(5015));
    const chats = new Map([[5000, 's-A']]);
    expect(chatOf(5020, procs, new Set([IDX, HOST]), chats, 32)).toBe('s-A');
    expect(chatOf(5020, procs, new Set([IDX, HOST]), new Map(), 32)).toBeUndefined();
    expect(chatOf(HOST, procs, new Set([IDX, HOST]), chats, 32)).toBeUndefined();
    // a server reparented to launchd has no chat above it
    expect(chatOf(5020, parseProcs(psOf(1)), new Set([IDX, HOST]), chats, 32)).toBeUndefined();
  });
  const scanDeps = (state: { ps: string; chats: Map<number, string> | null }, over: Partial<ScannerDeps> = {}): ScannerDeps => ({
    exec: async (file, args) => (file === 'ps' ? state.ps : args.includes('cwd') ? `p5020\nfcwd\nn${PROJECT}` : 'p5020\nn*:5173'),
    probe: async () => 'http', projects: () => [{ id: 'shop', path: PROJECT }], ownPids: () => new Set([IDX, HOST]),
    ignoreCommands: DEV_SERVER.ignoreCommands, maxAncestors: 4, emit: vi.fn(), chatPids: async () => state.chats, ...over,
  });
  it('names the chat, then flags the server as left running once that chat has ended (and keeps the flag while the host cannot answer)', async () => {
    const state = { ps: psOf(5015), chats: new Map([[5000, 's-A']]) as Map<number, string> | null };
    const emit = vi.fn();
    const sc = new DevServerScanner(scanDeps(state, { emit }), 1_000);
    await sc.tick();
    expect(sc.current('shop')).toEqual([expect.objectContaining({ port: 5173, pid: 5020, chatId: 's-A' })]);
    expect(sc.current('shop')[0]!.leaked).toBeUndefined();
    // the chat ends: its process is gone, the server was reparented to launchd and keeps listening
    state.ps = psOf(1); state.chats = new Map();
    await sc.tick();
    expect(sc.current('shop')[0]).toMatchObject({ chatId: 's-A', leaked: true });
    expect(emit).toHaveBeenLastCalledWith('shop', [expect.objectContaining({ leaked: true })]);
    // the host does not answer: the flag stays as it was, nothing is invented
    state.chats = null;
    await sc.tick();
    expect(sc.current('shop')[0]).toMatchObject({ chatId: 's-A', leaked: true });
  });
  it('a server no chat started carries no chat and is never flagged', async () => {
    const state = { ps: psOf(1), chats: new Map([[5000, 's-A']]) as Map<number, string> | null };
    const sc = new DevServerScanner(scanDeps(state), 1_000);
    await sc.tick(); await sc.tick();
    expect(sc.current('shop')[0]!.chatId).toBeUndefined();
    expect(sc.current('shop')[0]!.leaked).toBeUndefined();
  });

  describe('stopDevServer', () => {
    const listed = [{ url: 'http://localhost:5173', port: 5173, pid: 5020, process: 'node' }];
    const rig = (procs: Map<number, string>, ppids: Map<number, number>, behave: (pid: number, sig: string) => void, own = new Set([IDX, HOST])) => {
      const sent: Array<[number, string]> = [];
      const d: StopDeps = {
        exec: async () => [...procs].map(([pid, cmd]) => ` ${pid} ${ppids.get(pid) ?? 1} ${cmd}`).join('\n'),
        signal: (pid, sig) => { sent.push([pid, sig]); const had = procs.has(pid); behave(pid, sig); return had; },
        ownPids: () => own, sleep: async () => undefined, graceMs: 600, pollMs: 200,
      };
      return { d, sent };
    };
    const tree = () => ({
      procs: new Map<number, string>([[IDX, 'IDX'], [HOST, 'host'], [5000, 'claude'], [5020, 'node vite'], [5021, 'esbuild --service'], [9999, 'unrelated']]),
      ppids: new Map<number, number>([[5020, 5000], [5021, 5020], [9999, 5000], [5000, HOST]]),
    });
    it('processTree lists children before parents and nothing outside the tree', () => {
      const t = tree();
      const procs = parseProcs([...t.procs].map(([pid, cmd]) => ` ${pid} ${t.ppids.get(pid) ?? 1} ${cmd}`).join('\n'));
      expect(processTree(5020, procs)).toEqual([5021, 5020]);
    });
    it('stops only that pid and its children, by pid, with SIGTERM (a sibling and the chat are never touched)', async () => {
      const t = tree();
      const { d, sent } = rig(t.procs, t.ppids, (pid, sig) => { if (sig === 'SIGTERM') t.procs.delete(pid); });
      expect(await stopDevServer(d, listed, 5020)).toEqual({ ok: true, stopped: 2, forced: 0 });
      expect(sent).toEqual([[5021, 'SIGTERM'], [5020, 'SIGTERM']]);
      expect(t.procs.has(5000)).toBe(true); expect(t.procs.has(9999)).toBe(true);
    });
    it('a server that ignores SIGTERM gets SIGKILL after the grace; a still-running one is reported', async () => {
      const t = tree();
      const { d, sent } = rig(t.procs, t.ppids, (pid, sig) => { if (sig === 'SIGKILL') t.procs.delete(pid); });
      expect(await stopDevServer(d, listed, 5020)).toEqual({ ok: true, stopped: 2, forced: 2 });
      expect(sent.filter(([, s]) => s === 'SIGKILL').map(([p]) => p).sort()).toEqual([5020, 5021]);
      const t2 = tree();
      const stuck = rig(t2.procs, t2.ppids, () => undefined);
      expect(await stopDevServer(stuck.d, listed, 5020)).toEqual({ ok: false, reason: 'still-running' });
    });
    it('refuses a pid the scan did not list, IDX\'s own processes, and never signals a reused pid running something else', async () => {
      const t = tree();
      const a = rig(t.procs, t.ppids, () => undefined);
      expect(await stopDevServer(a.d, listed, 9999)).toEqual({ ok: false, reason: 'not-listed' });
      expect(await stopDevServer(a.d, listed, 1)).toEqual({ ok: false, reason: 'not-listed' });
      expect(a.sent).toEqual([]);
      const own = rig(t.procs, t.ppids, () => undefined, new Set([IDX, HOST, 5020]));
      expect(await stopDevServer(own.d, listed, 5020)).toEqual({ ok: false, reason: 'own-process' });
      expect(own.sent).toEqual([]);
      // 5021 exits on SIGTERM and its pid is reused by another program: 5020 still runs, so only 5020 is killed
      const t3 = tree();
      const reuse = rig(t3.procs, t3.ppids, (pid, sig) => {
        if (sig === 'SIGTERM' && pid === 5021) t3.procs.set(5021, 'someone-elses-app');
        if (sig === 'SIGKILL') t3.procs.delete(pid);
      });
      expect(await stopDevServer(reuse.d, listed, 5020)).toMatchObject({ ok: true });
      expect(reuse.sent).not.toContainEqual([5021, 'SIGKILL']);
    });
  });
});

describe('ticket 1919: how often the Mac is scanned', () => {
  it('seldom with no window showing the list, every few seconds while one does, and a silent listener is not asked every time', async () => {
    vi.useFakeTimers();
    let spawns = 0;
    const probe = vi.fn(async () => null);
    const s = new DevServerScanner({
      exec: async (file, args) => { spawns += 1; return file === 'ps' ? ' 10 1 node x' : args.includes('cwd') ? 'p10\nfcwd\nn/w/shop' : 'p10\nn*:5432'; },
      probe, projects: () => [{ id: 'shop', path: '/w/shop' }], ownPids: () => new Set<number>(), ignoreCommands: [], maxAncestors: 4, emit: vi.fn(),
      chatPids: async () => { spawns += 1; return new Map(); }, // the host runs `ps` for it
    }, DEV_SERVER.scanIntervalMs, DEV_SERVER.idleScanIntervalMs);
    s.start();
    await vi.advanceTimersByTimeAsync(60_000);
    spawns = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spawns).toBe(8); // two scans of four programs a minute, was twenty scans
    spawns = 0;
    probe.mockClear();
    for (let i = 0; i < 20; i++) { s.watch('shop'); await vi.advanceTimersByTimeAsync(DEV_SERVER.scanIntervalMs); }
    expect(spawns).toBeGreaterThanOrEqual(60);
    expect(probe.mock.calls.length).toBeLessThanOrEqual(2);
    s.stop();
    vi.useRealTimers();
  });
});
