import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../host/host-api';
import { menuBarModel, menuBarOff, menuChats, needsCount, type MenuBarEntry } from './menu-bar';

const item = (sessionId: string, kind: AttentionItem['kind'], since: number, projectId = 'p1'): AttentionItem => ({ sessionId, projectId, kind, since });

const labels = (items: readonly MenuBarEntry[]): string[] => items.flatMap((i) => (i.kind === 'sep' ? ['—'] : [i.label]));

describe('menu bar', () => {
  it('says all clear when nothing is working and nothing needs you', () => {
    const model = menuBarModel({ working: 0, needs: 0, projectName: () => 'Idx', chats: [] });
    expect(model.title).toBe('All clear');
    // ticket 1503: the menu bar itself shows the mark alone; "All clear" is the hover text and the first menu row.
    expect(model.barText).toBe('');
    expect(labels(model.items)).toEqual(['All clear', '—', 'Open inbox']);
    expect(model.items[0]).toMatchObject({ enabled: false });
    expect(model.items[2]).toMatchObject({ action: { type: 'inbox' } });
  });

  it('ticket 1503: words sit in the menu bar only when there is a count to read', () => {
    expect(menuBarModel({ working: 1, needs: 0, projectName: () => '', chats: [] }).barText).toBe('1 working');
    expect(menuBarModel({ working: 0, needs: 2, projectName: () => '', chats: [] }).barText).toBe('2 need you');
  });

  it('ticket 1503: a run with its windows kept off screen puts nothing in the menu bar', () => {
    expect(menuBarOff({ IDX_HIDE_WINDOWS: '1' })).toBe(true);
    expect(menuBarOff({ IDX_HIDE_WINDOWS: '0' })).toBe(false);
    expect(menuBarOff({})).toBe(false);
  });

  it('drops a zero half of the title', () => {
    expect(menuBarModel({ working: 1, needs: 0, projectName: () => '', chats: [] }).title).toBe('1 working');
    expect(menuBarModel({ working: 0, needs: 1, projectName: () => '', chats: [] }).title).toBe('1 needs you');
    expect(menuBarModel({ working: 2, needs: 3, projectName: () => '', chats: [] }).title).toBe('2 working · 3 need you');
  });

  it('groups by project, newest project first, and offers Allow, Deny and Open on a permission', () => {
    const chats = menuChats({
      attention: [item('old', 'question', 10, 'a'), item('new', 'permission', 50, 'b'), item('mid', 'error', 40, 'b'), item('done', 'done', 90, 'b')],
      titles: { new: 'Fix login', old: 'Ask', mid: 'Broke' },
      pending: { new: 'perm1' },
      workers: [{ childId: 'c1', mainId: 'lead', projectId: 'a', task: 'Write tests', state: 'queued', createdAt: 60 }],
    });
    expect(chats.map((c) => c.id)).toEqual(['worker:c1', 'old', 'new', 'mid']);
    const model = menuBarModel({ working: 2, needs: needsCount([item('old', 'question', 10, 'a'), item('new', 'permission', 50, 'b'), item('mid', 'error', 40, 'b'), item('done', 'done', 90)]), projectName: (id) => (id === 'a' ? 'Alpha' : 'Beta'), chats });
    expect(model.title).toBe('2 working · 3 need you');
    const permission = model.items.find((i) => i.kind === 'item' && i.label === 'Fix login');
    expect(permission && permission.kind === 'item' ? permission.submenu?.map((s) => s.kind === 'item' ? s.label : '') : []).toEqual(['Allow', 'Deny', 'Open']);
    expect(needsCount([item('s', 'done', 1)])).toBe(0);
  });

  it('does not list a worker whose chat is already needing you', () => {
    const chats = menuChats({
      attention: [item('child', 'permission', 5, 'p')],
      titles: {},
      pending: {},
      workers: [{ childId: 'c', mainId: 'lead', sessionId: 'child', projectId: 'p', task: 'Same', state: 'needs_you', createdAt: 9 }],
    });
    expect(chats.map((c) => c.id)).toEqual(['child']);
  });
});
