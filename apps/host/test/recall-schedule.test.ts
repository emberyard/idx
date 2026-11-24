import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECALL } from '@idx/protocol/config-recall';
import type { HostSettings } from '@idx/protocol/schemas';
import { RecallService } from '../src/recall/recall-service.js';
import type { RecallHomes } from '../src/recall/sources.js';

describe('RecallService schedule', () => {
  const dirs: string[] = [];
  afterEach(() => { vi.useRealTimers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('a second start replaces the first timer, and stop cancels it', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(`${tmpdir()}/idx-recall-`);
    dirs.push(dir);
    const homes = vi.fn((): RecallHomes => ({ home: '/no/such', claude: '/no/such', codex: '/no/such', gemini: '/no/such', grok: '/no/such', cursor: '/no/such' }));
    const svc = new RecallService({
      dataDir: dir, log: () => undefined, now: () => 0, homes,
      settings: { get: () => ({ recallIndex: true } as HostSettings) },
    });
    svc.start();
    svc.start();
    svc.stop();
    await vi.advanceTimersByTimeAsync(RECALL.schedule.firstMs + 1000);
    expect(homes).not.toHaveBeenCalled();
  });
});
