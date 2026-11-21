import { describe, expect, it } from 'vitest';
import { attentionKindToInbox, inQuietHours, kindEnabled, menuBarTitle, orderByProjectNewest, projectGroups, shouldNotify } from '../src/attention-inbox.js';

const row = (id: string, projectId: string, at: number) => ({ id, projectId, at });

describe('inbox order', () => {
  it('puts the project with the newest item first, and newest first inside the project', () => {
    const ordered = orderByProjectNewest([
      row('old-a', 'a', 1),
      row('new-b', 'b', 50),
      row('new-a', 'a', 40),
      row('old-b', 'b', 10),
    ]);
    expect(ordered.map((r) => r.id)).toEqual(['new-b', 'old-b', 'new-a', 'old-a']);
    expect(projectGroups(ordered).map((g) => g.projectId)).toEqual(['b', 'a']);
  });

  it('breaks a tie on the id so two items at one time do not swap', () => {
    expect(orderByProjectNewest([row('b', 'p', 5), row('a', 'p', 5)]).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('quiet hours and kinds', () => {
  it('is off when either hour is missing or they are the same, and it wraps midnight', () => {
    expect(inQuietHours(null, 7, 3)).toBe(false);
    expect(inQuietHours(22, null, 23)).toBe(false);
    expect(inQuietHours(9, 9, 9)).toBe(false);
    expect(inQuietHours(22, 7, 23)).toBe(true);
    expect(inQuietHours(22, 7, 3)).toBe(true);
    expect(inQuietHours(22, 7, 12)).toBe(false);
    expect(inQuietHours(9, 17, 9)).toBe(true);
    expect(inQuietHours(9, 17, 17)).toBe(false);
  });

  it('a missing kind is on, a finished long run follows the finish switch, and quiet hours silence a banner', () => {
    expect(kindEnabled('approval', undefined, false)).toBe(true);
    expect(kindEnabled('question', { question: false }, false)).toBe(false);
    expect(kindEnabled('longRun', undefined, false)).toBe(false);
    expect(kindEnabled('longRun', undefined, true)).toBe(true);
    expect(attentionKindToInbox('permission')).toBe('approval');
    expect(attentionKindToInbox('done')).toBe('longRun');
    expect(shouldNotify({ master: true, kind: 'approval', finished: false, quietStart: 22, quietEnd: 7, hour: 23 })).toBe(false);
    expect(shouldNotify({ master: false, kind: 'failure', finished: false, quietStart: null, quietEnd: null, hour: 12 })).toBe(false);
    expect(shouldNotify({ master: true, kind: 'failure', flags: { failure: false }, finished: false, quietStart: null, quietEnd: null, hour: 12 })).toBe(false);
    expect(shouldNotify({ master: true, kind: 'approval', finished: false, quietStart: null, quietEnd: null, hour: 12 })).toBe(true);
  });
});

describe('menu bar title', () => {
  it('names both counts, drops a zero, and is quiet when both are zero', () => {
    expect(menuBarTitle(2, 3)).toBe('2 working · 3 need you');
    expect(menuBarTitle(1, 0)).toBe('1 working');
    expect(menuBarTitle(0, 1)).toBe('1 needs you');
    expect(menuBarTitle(0, 0)).toBe('All clear');
  });
});
