import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { JobLedger, type LedgerJob } from '../src/sessions/job-ledger.js';
import { RestartService } from '../src/sessions/restart-service.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { transcriptFilePath, transcriptFileState, transcriptPermissionMode } from '../src/sessions/transcript-file.js';
import { makeTestEnv, seedProject, sessionFixture } from './helpers.js';

/** A temp dir that is already a realpath, removed even when a case left it mode 000. */
async function withTmp(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1196-')));
  try {
    await run(dir);
  } finally {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
}

const job = (over: Partial<Omit<LedgerJob, 'status' | 'endedAt' | 'endReason' | 'lastOutput'>> = {}): Omit<LedgerJob, 'status' | 'endedAt' | 'endReason' | 'lastOutput'> => ({
  id: 'job-1', sessionId: 's1', messageId: 'job:job-1', pid: 42, command: 'python3 pull.py', cwd: '/tmp/工作', logPath: null,
  startedAt: 10, procStartedAt: 8, pgid: 42, ...over,
});

describe('IDX-1196 session lifecycle edges', () => {
  it('transcript write torn mid-file is not treated as a complete turn', async () => {
    await withTmp(async (root) => {
      const cfg = join(root, 'cfg');
      const cwd = join(root, 'proj');
      mkdirSync(cfg, { recursive: true });
      mkdirSync(cwd, { recursive: true });
      const write = (id: string, body: string): void => {
        const file = transcriptFilePath(cfg, cwd, id);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
      };

      // Crash mid-write of the first user record: the line matches a conversation but does not parse.
      write('torn', '{"type":"user","message":{"content":"hel');
      expect(await transcriptFileState(cfg, cwd, 'torn')).toBe('empty');

      // A finished record stays a conversation even when the next line was cut off.
      write('ok', '{"type":"user","message":{"content":"hi"}}\n{"type":"assistant","message":{"content":"partial');
      expect(await transcriptFileState(cfg, cwd, 'ok')).toBe('conversation');

      // `"type":"user"` nested under a system row matches the scan, but it is not a turn.
      write('bait', '{"type":"system","payload":{"type":"user"}}\n');
      expect(await transcriptFileState(cfg, cwd, 'bait')).toBe('empty');

      // Hundreds of KB of startup noise must not hide a real record, and must not be rejected as too big.
      const huge = `${'{"type":"system","subtype":"noise"}\n'.repeat(12_000)}{"type":"assistant","message":{"content":"late"}}\n`;
      expect(huge.length).toBeGreaterThan(200_000);
      write('big', huge);
      expect(await transcriptFileState(cfg, cwd, 'big')).toBe('conversation');
    });
  });

  it('permission denied on a transcript is not treated as no conversation', async () => {
    await withTmp(async (root) => {
      const cfg = join(root, 'cfg');
      const cwd = join(root, 'proj');
      mkdirSync(cwd, { recursive: true });
      // Readable, this file is an empty startup transcript (no user or assistant record).
      const file = transcriptFilePath(cfg, cwd, 'locked');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '{"type":"permission-mode","permissionMode":"plan"}\n');
      expect(await transcriptFileState(cfg, cwd, 'locked')).toBe('empty');
      expect(await transcriptPermissionMode(cfg, cwd, 'locked')).toBe('plan');

      const dir = dirname(file);
      chmodSync(dir, 0o000);
      try {
        // Unreadable: do not report "empty" (that burns the id) or "none" (that mints a second one).
        expect(await transcriptFileState(cfg, cwd, 'locked')).toBe('conversation');
        expect(await transcriptPermissionMode(cfg, cwd, 'locked')).toBeNull();
      } finally {
        chmodSync(dir, 0o755);
      }

      chmodSync(file, 0o000);
      try {
        expect(await transcriptFileState(cfg, cwd, 'locked')).toBe('conversation');
        expect(await transcriptPermissionMode(cfg, cwd, 'locked')).toBeNull();
      } finally {
        chmodSync(file, 0o644);
      }
    });
  });

  it('unicode NFC and NFD folder paths share one transcript file', async () => {
    await withTmp(async (root) => {
      const cfg = join(root, 'cfg');
      mkdirSync(cfg);
      const nfc = join(root, 'café-项目');
      const nfd = join(root, 'café-项目'.normalize('NFD'));
      expect(nfc).not.toBe(nfd);
      // A folder that is already gone still has to collapse to one key, or the next launch looks in the wrong place.
      expect(transcriptFilePath(cfg, join(root, 'gone-café'), 'id-1')).toBe(transcriptFilePath(cfg, join(root, 'gone-café'.normalize('NFD')), 'id-1'));

      mkdirSync(nfc, { recursive: true });
      const id = 'sess-1';
      const viaNfc = transcriptFilePath(cfg, nfc, id);
      const viaNfd = transcriptFilePath(cfg, nfd, id);
      expect(viaNfd).toBe(viaNfc);
      mkdirSync(dirname(viaNfc), { recursive: true });
      writeFileSync(viaNfc, '{"type":"user","message":{"content":"你好"}}\n');
      expect(await transcriptFileState(cfg, nfd, id)).toBe('conversation');
      expect(await transcriptFileState(cfg, nfc, id)).toBe('conversation');
    });
  });

  it('duplicate record after finish does not resurrect the job, and an unknown id is a no-op', () => {
    const db = openDatabase(':memory:');
    try {
      const ledger = new JobLedger(db);
      expect(ledger.get('missing')).toBeUndefined();
      ledger.finish('missing', 'ended', 1, 'nope', null);
      expect(ledger.running()).toEqual([]);
      expect(ledger.prune(1)).toBe(0);

      const first = job();
      ledger.record(first);
      // A second sighting of the same still-running job may refresh the process, but it is still one row.
      ledger.record(job({ pid: 99, command: 'python3 pull.py --again', pgid: 99, procStartedAt: 9 }));
      expect(ledger.running()).toEqual([expect.objectContaining({ id: 'job-1', status: 'running', pid: 99, command: 'python3 pull.py --again', pgid: 99 })]);

      const huge = `${'出'.repeat(40_000)}\n${'x'.repeat(200_000)}`;
      expect(huge.length).toBeGreaterThan(200_000);
      ledger.finish('job-1', 'ended', 50, 'gone after restart', huge);
      // A late duplicate finish (crash replay, a second poll) keeps the first outcome.
      ledger.finish('job-1', 'stopped', 80, 'stopped by you', 'nope');
      expect(ledger.get('job-1')).toMatchObject({ status: 'ended', endedAt: 50, endReason: 'gone after restart', lastOutput: huge, pid: 99, cwd: '/tmp/工作' });

      // The same id recorded again after it ended must not rewrite the process that actually ran, or look running.
      ledger.record(job({ pid: 7, command: 'other-program', cwd: '/elsewhere', pgid: 7, procStartedAt: 70 }));
      expect(ledger.get('job-1')).toMatchObject({
        status: 'ended', endedAt: 50, endReason: 'gone after restart', lastOutput: huge, pid: 99, command: 'python3 pull.py --again', cwd: '/tmp/工作', pgid: 99, procStartedAt: 9,
      });
      expect(ledger.running().map((j) => j.id)).toEqual([]);

      ledger.record(job({ id: 'still', pid: 4, startedAt: 110 }));
      expect(ledger.prune(1_000)).toBe(1);
      expect(ledger.get('job-1')).toBeUndefined();
      expect(ledger.running().map((j) => j.id)).toEqual(['still']);
    } finally {
      db.close();
    }
  });

  it('terminal ended while the restart note is still waiting puts the mark back', async () => {
    const env = makeTestEnv();
    try {
      seedProject(env.deps.db);
      const store = new SessionStore(env.deps.db);
      const writes: string[] = [];
      const sends: string[] = [];
      const svc = new RestartService({
        store,
        now: () => 5_000,
        log: () => undefined,
        settings: () => ({}),
        emitSession: () => undefined,
        emitMessage: () => undefined,
        send: async (_id, text) => { sends.push(text); },
        terminals: () => ({
          has: (id) => id === 't1',
          restoredPending: () => false,
          rerun: async () => undefined,
          write: (_id, data) => { writes.push(data); },
          listen: () => () => undefined,
        }),
        isAntigravity: () => false,
        meteredQuiet: () => false,
        isGeminiTerminal: () => false,
      });

      expect(await svc.continue('no-such-session')).toEqual({ sent: false });
      svc.terminalEnded('no-such-session', 't-missing');

      store.insertSession(sessionFixture({ handoff: undefined }));
      store.setHandoff('s1', { terminalId: 't1', since: 1 });
      const mark = { at: 1, was: 'working' as const };
      expect(store.setRestartInterrupt('s1', mark)).toBe(true);
      // The same mark written twice is not a second interrupt.
      expect(store.setRestartInterrupt('s1', mark)).toBe(false);

      expect(await svc.continue('s1')).toEqual({ sent: true, typed: 'later' });
      expect(store.getSession('s1')?.restartInterrupt).toBeUndefined();
      expect(writes).toEqual([]);
      expect(sends).toEqual([]);

      // The tab died before SessionStart. Nothing was typed, so Continue has to be available again.
      svc.terminalEnded('s1', 't1');
      expect(store.getSession('s1')?.restartInterrupt).toEqual(mark);
      svc.terminalEnded('s1', 't1');
      expect(store.getSession('s1')?.restartInterrupt).toEqual(mark);
      expect(writes).toEqual([]);

      // Pressing Continue again arms once more; a second end puts the same mark back, not a new one.
      expect(await svc.continue('s1')).toEqual({ sent: true, typed: 'later' });
      expect(store.getSession('s1')?.restartInterrupt).toBeUndefined();
      svc.terminalEnded('s1', 't1');
      expect(store.getSession('s1')?.restartInterrupt).toEqual(mark);
      expect(writes).toEqual([]);
    } finally {
      env.cleanup();
    }
  });
});
