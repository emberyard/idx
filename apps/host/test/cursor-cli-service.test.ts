import { describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { CursorCliService, type CursorRun } from '../src/cursor/cursor-cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';

const STATUS_OUT = ' Starting login process...\n\n\u001b[2K\u001b[1A\u001b[2K\u001b[GChecking authentication status...\n\u001b[2K\u001b[1A\u001b[2K\u001b[G\n Not logged in\n\n'; // captured live, 2026.01.23

/** A machine with these executables (each answering `--version` as listed); the login shell's PATH is `/bin2`. */
function machine(exes: Record<string, string>, opts: { status?: string; env?: Record<string, string> } = {}) {
  const io: ResolverIo = {
    isExecutable: async (p) => p in exes,
    listDir: async () => [],
    loginShellPath: async () => ({ path: '/bin2', timedOut: false }),
  };
  const runs: string[] = [];
  const run: CursorRun = async (file, args) => {
    runs.push(`${file} ${args.join(' ')}`);
    if (args[0] === '--version') return { code: 0, stdout: exes[file] ?? '', timedOut: false };
    return { code: 0, stdout: opts.status ?? STATUS_OUT, timedOut: false };
  };
  const svc = (setting?: string) => new CursorCliService({ setting: () => setting, env: { SHELL: '/bin/zsh', ...(opts.env ?? {}) }, home: '/h', io, run });
  return { svc, runs };
}

describe('CursorCliService (IDX-459)', () => {
  it('finds cursor-agent and reports version and a signed-out state with the hint, never logging in', async () => {
    const { svc, runs } = machine({ '/bin2/cursor-agent': '2026.01.23-916f423\n' });
    const c = await svc().check({ profileEnv: {} });
    expect(c).toMatchObject({ found: true, path: '/bin2/cursor-agent', binary: 'cursor-agent', version: '2026.01.23-916f423', signedIn: false });
    expect(c.signInHint).toContain('`cursor-agent login`');
    expect(runs.some((r) => /login/.test(r.replace('status', '')))).toBe(false);
    expect(runs).toContain('/bin2/cursor-agent status');
  });

  it('on this Mac `agent` is Grok Build\'s: it is never used as Cursor', async () => {
    const { svc } = machine({ '/bin2/agent': 'grok 1.0.67 (2fe064390d07) [stable]\n' });
    const c = await svc().check({ profileEnv: {} });
    expect(c.found).toBe(false);
    expect(c.error).toMatch(/Grok Build/);
    await expect(svc().path()).rejects.toMatchObject({ code: RpcErrorCode.CursorNotFound });
  });

  it('cursor-agent wins over a Grok `agent`; a real Cursor `agent` is accepted when it is the only one', async () => {
    const both = machine({ '/bin2/agent': 'grok 1.0.67 (x)\n', '/bin2/cursor-agent': '2026.01.23-916f423\n' });
    expect((await both.svc().check({ profileEnv: {} })).path).toBe('/bin2/cursor-agent');
    const only = machine({ '/bin2/agent': '2026.02.01-abcdef0\n' });
    expect(await only.svc().check({ profileEnv: {} })).toMatchObject({ found: true, binary: 'agent' });
  });

  it('a CURSOR_API_KEY in the account counts as signed in without running status', async () => {
    const { svc, runs } = machine({ '/bin2/cursor-agent': '2026.01.23-916f423\n' });
    expect(await svc().check({ profileEnv: { CURSOR_API_KEY: 'k' } })).toMatchObject({ signedIn: true });
    expect(runs.some((r) => r.endsWith(' status'))).toBe(false);
  });

  it('honours the Settings path', async () => {
    const { svc } = machine({ '/opt/c/cursor-agent': '2026.01.23-916f423\n', '/bin2/cursor-agent': '2026.01.23-916f423\n' });
    expect(await svc('/opt/c/cursor-agent').check({ profileEnv: {} })).toMatchObject({ path: '/opt/c/cursor-agent', source: 'setting' });
  });

  it('not installed: a typed CursorNotFound with the install hint', async () => {
    const { svc } = machine({});
    await expect(svc().ensure()).rejects.toMatchObject({ code: RpcErrorCode.CursorNotFound, message: expect.stringContaining('cursor.com/docs/cli/installation') });
  });

  it('IDX-515: models() runs the list command only (no prompt, no login) and parses it; any failure is an empty list', async () => {
    const exes = { '/bin2/cursor-agent': '2026.10.22-27dcf5f\n' };
    const io: ResolverIo = { isExecutable: async (p) => p in exes, listDir: async () => [], loginShellPath: async () => ({ path: '/bin2', timedOut: false }) };
    const runs: string[] = [];
    let out: { code: number | null; stdout: string; timedOut: boolean } = { code: 0, stdout: 'Available models\n\nauto - Auto (default)\ncomposer-2.5 - Composer 2.5 (current)\ngpt-5.2 - GPT-5.2\n', timedOut: false };
    const run: CursorRun = async (file, args) => { runs.push(`${file} ${args.join(' ')}`); return args[0] === '--version' ? { code: 0, stdout: exes[file as keyof typeof exes] ?? '', timedOut: false } : out; };
    const svc = new CursorCliService({ setting: () => undefined, env: { SHELL: '/bin/zsh' }, home: '/h', io, run });
    expect((await svc.models({ profileEnv: {} })).map((m) => m.id)).toEqual(['auto', 'composer-2.5', 'gpt-5.2']);
    expect(runs).toContain('/bin2/cursor-agent models');
    expect(runs.some((r) => /login|acp| -p /.test(r))).toBe(false);
    out = { code: 1, stdout: '', timedOut: true };
    expect(await svc.models({ profileEnv: {} })).toEqual([]);
  });
});
