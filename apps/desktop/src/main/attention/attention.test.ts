import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { badgeCount, badgeText, newAttention, notificationCopy } from './attention';

const a = (sessionId: string, kind: AttentionItem['kind'], since: number = 1): AttentionItem => ({ sessionId, projectId: 'p1', kind, since });

describe('attention math', () => {
  it('IDX-636 badge counts distinct chats that need you; a finished reply never counts', () => {
    expect(badgeCount([a('s1', 'permission'), a('s1', 'question'), a('s2', 'error'), a('s3', 'done')])).toBe(2);
    expect(badgeCount([a('s3', 'done')])).toBe(0);
  });
  it('IDX-636 badge = the union of the windows\' Needs you lists (Stuck / Failing included); host items only with no report', () => {
    const items = [a('s1', 'permission'), a('s3', 'done')];
    expect(badgeCount(items, [['s1', 's9'], ['s1']])).toBe(2);
    expect(badgeCount(items, [[]])).toBe(0);
    expect(badgeCount(items, [])).toBe(1);
  });
  it('badge text', () => {
    expect([0, 5, 99, 150].map(badgeText)).toEqual(['', '5', '99', '99+']);
  });
  it('newAttention returns only unseen items', () => {
    expect(newAttention([a('s1', 'permission')], [a('s1', 'permission'), a('s1', 'permission', 2), a('s2', 'done')]))
      .toEqual([a('s1', 'permission', 2), a('s2', 'done')]);
  });
  it('copy uses the project name and a per-kind body', () => {
    expect(notificationCopy(a('s1', 'permission'), 'Sandbox 12')).toEqual({ title: 'Sandbox 12', body: 'Needs your permission to continue' });
    expect(notificationCopy(a('s1', 'question'))).toEqual({ title: PRODUCT_NAME, body: 'Has a question for you' });
    expect(notificationCopy(a('s1', 'error')).body).toBe('Stopped with an error');
    expect(notificationCopy(a('s1', 'done')).body).toBe('Finished');
  });
});

describe('permission line, dock entries (IDX-30)', () => {
  it('a permission line names the tool and its command or file, capped', async () => {
    const { permissionLine } = await import('./attention');
    expect(permissionLine({ tool: 'Bash', input: { command: 'pnpm test' } })).toBe('Bash: pnpm test');
    expect(permissionLine({ tool: 'Edit', input: { file_path: '/p/a.ts' } })).toBe('Edit: /p/a.ts');
    expect(permissionLine({ tool: 'WebFetch', input: 7 })).toBe('WebFetch');
    expect(permissionLine({ tool: 'Bash', input: { command: 'x'.repeat(300) } }).length).toBeLessThanOrEqual(120);
    expect(notificationCopy(a('s1', 'permission'), 'One', 'Bash: pnpm test')).toEqual({ title: 'One', body: 'Needs your permission: Bash: pnpm test' });
  });
  it('Dock rows read "<project> — <session title>", so two waiting sessions of one project differ', async () => {
    const { dockEntries } = await import('./attention');
    const titles: Record<string, string> = { s1: 'Fix login', s2: 'Draft README' };
    expect(dockEntries([a('s1', 'permission', 1), a('s2', 'question', 2)], () => 'idx', (id) => titles[id]).map((e) => e.label))
      .toEqual(['idx — Fix login', 'idx — Draft README']);
  });
  it('the Dock lists sessions waiting on you, oldest first, one row each, named by project', async () => {
    const { dockEntries } = await import('./attention');
    const items = [a('s2', 'question', 5), a('s1', 'permission', 1), a('s1', 'question', 2), a('s3', 'done', 0)];
    expect(dockEntries(items, (id) => (id === 'p1' ? 'idx' : undefined))).toEqual([
      { sessionId: 's1', projectId: 'p1', label: 'idx — needs your permission' },
      { sessionId: 's2', projectId: 'p1', label: 'idx — has a question' },
    ]);
  });
});

describe('IDX-403 a failed background job notifies with its own line', () => {
  it('an item with a summary says it (not "Stopped with an error"); the chat title still leads', () => {
    const item: AttentionItem = { sessionId: 's1', projectId: 'p1', kind: 'error', since: 1, summary: 'Background job failed: python3 pull2.py' };
    expect(notificationCopy(item, 'Proj')).toEqual({ title: 'Proj', body: 'Background job failed: python3 pull2.py' });
    expect(notificationCopy(item, 'Proj', undefined, PRODUCT_NAME, 'Upload')).toEqual({ title: 'Proj', body: 'Upload: Background job failed: python3 pull2.py' });
    expect(notificationCopy({ ...item, summary: undefined }, 'Proj').body).toBe('Stopped with an error');
  });
});
