import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { buildArchive, matchesArchive, reasonText } from './entries';

const repo = makeProject({ id: 'r1', name: 'site', kind: 'repo', path: '/code/site', archived: true, archivedAt: 3000, archivedReason: 'you' });
const box = makeProject({ id: 'b1', name: 'Experiment', kind: 'sandbox', quick: false, path: '/sb/exp', archived: true, archivedAt: 5000, archivedReason: 'idle' });
const quick = makeProject({ id: 'q1', name: 'chat-abc123', kind: 'sandbox', quick: true, path: '/sb/q', archived: true, archivedAt: 1000 });
const live = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });

describe('ticket 174 buildArchive', () => {
  it('groups Projects / Sandboxes / Chats, newest archived first, skipping live items and shells', () => {
    const e = buildArchive([repo, box, quick, live], [
      makeSession({ id: 's1', projectId: 'p1', title: 'Old chat', archived: true, archivedAt: 4000, archivedReason: 'you' }),
      makeSession({ id: 's2', projectId: 'p1', title: 'Live chat' }),
      makeSession({ id: 's3', projectId: 'p1', kind: 'shell', archived: true }),
      makeSession({ id: 's4', projectId: 'q1', title: 'Inside the quick chat', archived: true }),
    ]);
    expect(e.map((x) => [x.key, x.group])).toEqual([
      ['project:b1', 'Sandboxes'], ['session:s1', 'Chats'], ['project:r1', 'Projects'], ['project:q1', 'Chats'],
    ]);
    expect(e.find((x) => x.key === 'session:s1')?.where).toBe('idx');
  });

  it('says why: auto-archived (with the idle days), by you, or just archived for items from before it was recorded', () => {
    expect(reasonText({ reason: 'idle' }, 14)).toBe('auto-archived: idle 14 days');
    expect(reasonText({ reason: 'empty' })).toBe('auto-archived: empty chat');
    expect(reasonText({ reason: 'you' })).toBe('archived by you');
    expect(reasonText({ reason: null })).toBe('archived');
  });

  it('searches title and place', () => {
    const [e] = buildArchive([repo], []);
    expect(matchesArchive(e!, 'SITE')).toBe(true);
    expect(matchesArchive(e!, '/code')).toBe(true);
    expect(matchesArchive(e!, 'nope')).toBe(false);
  });
});
