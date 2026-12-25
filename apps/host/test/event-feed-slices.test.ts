import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localDay } from '@idx/protocol/observability';
import { openDatabase } from '../src/db/database.js';
import { EventReader } from '../src/events/event-reader.js';
import { RecallIndex } from '../src/recall/recall-index.js';

const T0 = new Date(2026, 11, 13, 10).getTime();

describe('ticket 2007: sliced reads', () => {
  it('reads every span, approval and turn of the range across many steps', () => {
    const db = openDatabase(':memory:');
    db.pragma('foreign_keys = OFF');
    const span = db.prepare("INSERT INTO time_spans (id, kind, start_ts, end_ts, hb_ts, day, session_id) VALUES (?, 'agent', ?, ?, ?, ?, 's1')");
    const perm = db.prepare("INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, 's1', 'Bash', '{}', 'allow', ?)");
    const turn = db.prepare("INSERT INTO usage_events (id, kind, ts, day, origin, cost_source) VALUES (?, 'turn', ?, ?, 'chat', 'none')");
    // Three sizes around the step: under, exactly and well over one step of spans and approvals.
    for (let i = 0; i < 1234; i++) span.run(`a${String(i).padStart(5, '0')}`, T0 + i, T0 + i + 1, T0, localDay(T0));
    for (let i = 0; i < 321; i++) perm.run(`p${i}`, T0 + i);
    for (let i = 0; i < 50; i++) turn.run(`turn:${i}`, T0 + i * 3_600_000, localDay(T0 + i * 3_600_000));
    const reader = new EventReader({ db });
    const count = (k: string, events = reader.read(T0, T0 + 3 * 86_400_000)): number => events.filter((e) => e.event.kind === k).length;
    expect(count('agent.work')).toBe(1234);
    expect(count('approval.asked')).toBe(321);
    expect(count('turn')).toBe(50);
    const it2 = reader.collectRecords(T0, T0 + 3 * 86_400_000);
    let steps = 0;
    let r = it2.next();
    for (; !r.done; r = it2.next()) steps++;
    expect(steps).toBeGreaterThan(8);
    expect(reader.read(T0, T0 + 3 * 86_400_000, T0, null, undefined, r.value)).toEqual(reader.read(T0, T0 + 3 * 86_400_000));
    db.close();
  });

  it('counts saved chats by folder the same way in slices', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-recall-'));
    const idx = new RecallIndex(join(dir, 'recall.db'));
    const db = (idx as unknown as { db: ReturnType<typeof openDatabase> }).db;
    const add = db.prepare("INSERT INTO chats (key, cli, native_id, path, folder, updated, n, agent) VALUES (?, 'claude', ?, 'p', ?, ?, ?, ?)");
    for (let i = 0; i < 2500; i++) add.run(`k${i}`, `n${i}`, `/f${i % 7}`, i, i % 5, i % 11 === 0 ? 1 : 0);
    const held = (_c: string, id: string): boolean => id === 'n8';
    expect(await idx.folderCountsSliced(held)).toEqual(idx.folderCounts(held));
    idx.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
