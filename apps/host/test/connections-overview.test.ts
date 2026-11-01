import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONNECTIONS } from '@idx/protocol/config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { assembleOverview, mcpNames, probeClis, type LocatedCli } from '../src/connections/overview.js';

const phone = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
  enabled: false, lan: false, port: 9, listening: 'off', lanUrls: [], devices: [],
  tailscale: { installed: false, running: false, serveCommand: 'tailscale serve' },
  ...over,
});

const PID = '11111111-1111-4111-8111-111111111111';

describe('connections overview (ticket 203)', () => {
  it('reads names from .mcp.json and ignores server values', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-mcp-'));
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'npx', env: { TOKEN: 'secret' } }, '  ': {} } }));
    expect(await mcpNames(dir)).toEqual(['github']);
    expect(await mcpNames(join(dir, 'missing'))).toEqual([]);
  });

  it('runs only --version, and keeps a version the locator already has', async () => {
    const args: string[][] = [];
    const locate = async (id: string): Promise<LocatedCli> => {
      if (id === 'claude') return { found: true, path: '/fake/claude' };
      if (id === 'cursor') return { found: true, path: '/fake/cursor-agent', version: '2026.10.22-abc' };
      return { found: false };
    };
    const rows = await probeClis(locate, async (_f, a) => { args.push([...a]); return { code: 0, stdout: 'claude 0.9.0\n', timedOut: false }; });
    expect(args).toEqual([['--version']]);
    expect(rows.find((r) => r.id === 'claude')).toMatchObject({ found: true, version: '0.9.0', unreadable: false });
    expect(rows.find((r) => r.id === 'cursor')?.version).toBe('2026.10.22-abc');
    expect(rows.find((r) => r.id === 'gemini')?.found).toBe(false);
  });

  it('names one next step and does not invent a plan', () => {
    const view = assembleOverview({
      now: 1_700_000_000_000,
      accounts: [{ id: 'a', label: 'Work', kind: 'claude-subscription' }],
      last: [{ id: 'a', state: 'signed-in', checkedAt: 1_700_000_000_000, details: { plan: 'Max' } }],
      projects: [{ id: PID, name: 'Demo', servers: ['github'] }],
      live: [{ projectId: PID, servers: [{ name: 'github', status: 'failed', toolCount: 0 }] }],
      phone: phone({ listening: 'loopback', enabled: true, devices: [{ id: 'p', name: 'Pocket', pairedAt: 1, connected: 1 }] }),
      clis: [
        { id: 'claude', label: 'Claude', found: true, version: '2.1.0', unreadable: false },
        { id: 'gemini', label: 'Gemini', found: false, unreadable: false },
      ],
    });
    expect(view.accounts[0]).toMatchObject({ cli: expect.stringMatching(/Claude/), signIn: 'Signed in', plan: 'Max' });
    expect(view.projects[0]?.servers).toEqual([{ name: 'github', state: 'Failed' }]);
    expect(view.phone).toMatchObject({ paired: 1, reachable: true, names: ['Pocket'] });
    expect(view.clis.find((c) => c.id === 'gemini')?.hint).toMatch(/Install Gemini/);
    expect(view.next).toBe(CONNECTIONS.copy.stepMissing('Gemini'));
    expect(JSON.stringify(view)).not.toMatch(/secret|TOKEN|signIn\(/);
  });

  it('asks to update a stale CLI before it asks for a phone', () => {
    const view = assembleOverview({
      now: Date.now(),
      accounts: [],
      last: [],
      projects: [],
      live: [],
      phone: phone(),
      clis: [{ id: 'claude', label: 'Claude', found: true, version: '0.9.0', unreadable: false }],
    });
    expect(view.clis[0]?.hint).toMatch(/Update Claude/);
    expect(view.next).toBe(CONNECTIONS.copy.stepStale('Claude'));
  });

  it('says an old check is old and does not claim the account was checked now', () => {
    const now = 1_800_000_000_000;
    const view = assembleOverview({
      now,
      accounts: [{ id: 'a', label: 'Work', kind: 'claude-subscription' }],
      last: [{ id: 'a', state: 'not-signed-in', checkedAt: now - CONNECTIONS.staleAfterMs - 1 }],
      projects: [],
      live: [],
      phone: phone({ listening: 'loopback' }),
      clis: [{ id: 'claude', label: 'Claude', found: true, version: '2.1.0', unreadable: false }],
    });
    expect(view.accounts[0]?.lastCheck).toMatch(/old/);
    expect(view.accounts[0]?.signIn).toBe('Not signed in');
    expect(view.next).toBe(CONNECTIONS.copy.stepSignIn);
  });
});
