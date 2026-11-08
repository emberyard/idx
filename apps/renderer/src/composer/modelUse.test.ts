import { describe, expect, it } from 'vitest';
import type { Message, Session } from '../host/rpc';
import { modelSections, recentIds, tallyModelUse } from './modelUse';
import type { ModelRow } from './models';

const session = (id: string, model: string | undefined, projectId: string, activity?: number): Session => ({
  id, projectId, profileId: 'p', kind: 'claude', title: id, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false,
  ...(model ? { model } : {}),
  ...(activity !== undefined ? { lastActivityAt: activity } : {}),
});

const usage = (sessionId: string, model: string, ts: number): Message => ({
  id: `${sessionId}-${ts}`, sessionId, role: 'system', ts, parts: [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 1, model }],
});

const row = (value: string, label = value): ModelRow => ({ value, label });

describe('model use', () => {
  it('counts only turns that named a model, and a chat once', () => {
    const sessions = { a: session('a', 'draft-only', 'p1'), b: session('b', 'saved', 'p1', 50) };
    const messages = { a: [usage('a', 'ran', 80), usage('a', 'ran', 90), usage('a', 'other', 15)] };
    const stats = tallyModelUse(sessions, messages, 'p1');
    expect(stats.get('ran')).toMatchObject({ replies: 2, chats: 1, inProject: true });
    expect(stats.get('other')?.replies).toBe(1);
    expect(stats.get('draft-only')).toBeUndefined();
    expect(stats.get('saved')).toMatchObject({ chats: 1, replies: 0 });
    expect(recentIds(stats)[0]).toBe('ran');
  });

  it('groups favourites, recent and the provider path', () => {
    const rows = [row('openrouter/anthropic/claude-sonnet'), row('qwen3-coder:7b'), row('local-only')];
    rows[2] = { ...rows[2]!, custom: true };
    const stats = new Map([['qwen3-coder:7b', { replies: 3, chats: 1, lastAt: 9, inProject: false }]]);
    const sections = modelSections(rows, 'OpenCode', stats, 'recent', ['openrouter/anthropic/claude-sonnet'], []);
    expect(sections.map((s) => s.id)).toContain('pinned');
    expect(sections.map((s) => s.id)).toContain('recent');
    expect(sections.find((s) => s.id === 'pinned')?.rows[0]?.value).toBe('openrouter/anthropic/claude-sonnet');
    expect(sections.find((s) => s.id === 'custom')?.rows[0]?.value).toBe('local-only');
    const flat = sections.flatMap((s) => s.rows.map((r) => r.value));
    expect(flat.filter((id) => id === 'qwen3-coder:7b')).toEqual(['qwen3-coder:7b']);
  });

  it('lists a model once: Most used keeps it when that sort is on, Recent does not repeat it', () => {
    const rows = [row('grok-4.7', 'Grok 4.7'), row('grok-4', 'Grok 4')];
    const stats = new Map([['grok-4.7', { replies: 1, chats: 1, lastAt: 9, inProject: true }]]);
    const most = modelSections(rows, 'Grok', stats, 'most', [], []);
    const values = most.flatMap((s) => s.rows.map((r) => r.value));
    expect(values.filter((id) => id === 'grok-4.7')).toEqual(['grok-4.7']);
    expect(most.find((s) => s.id === 'most')?.rows.map((r) => r.value)).toEqual(['grok-4.7']);
    expect(most.find((s) => s.id === 'recent-here')).toBeUndefined();
  });
});
