import { describe, expect, it } from 'vitest';
import { LABS } from '#config';
import { capWithMore, foldHitsIntoChats, fullTitle, headingOf, inDrawnOrder, kindOf, matchScore, oncePerChat, type PaletteItem, paletteCounts, rankPalette } from './palette';

const item = (o: Partial<PaletteItem>): PaletteItem => ({ id: o.label ?? 'x', group: 'Projects', label: 'x', recency: 0, running: false, run: () => {}, ...o });
const now = 10 * 86_400_000;

it('with no query: running projects first, then recency; commands last', () => {
  const r = rankPalette([
    item({ label: 'cmd', group: 'Commands' }),
    item({ label: 'old', recency: 1 }),
    item({ label: 'busy', running: true, recency: 0 }),
    item({ label: 'fresh', recency: now - 1000 }),
  ], '', now, 10);
  expect(r.map((i) => i.label)).toEqual(['busy', 'fresh', 'old', 'cmd']);
});
it('with a query: filters, boosts running among equal matches; the exact name still comes first (ticket 935)', () => {
  const r = rankPalette([item({ label: 'idx-app' }), item({ label: 'idx-site', running: true }), item({ label: 'blog' })], 'idx', now, 10);
  expect(r.map((i) => i.label)).toEqual(['idx-site', 'idx-app']);
  expect(rankPalette([item({ label: 'idx-site', running: true }), item({ label: 'idx' })], 'idx', now, 10)[0]!.label).toBe('idx');
});

it('ticket 76: with no query, group caps bound each group', () => {
  const mk = (group: 'Projects' | 'Chats' | 'Commands', i: number) => ({ id: `${group}${i}`, group, label: `${group} ${i}`, recency: i, running: false, run: () => {} });
  const items = [...Array.from({ length: 500 }, (_, i) => mk('Projects', i)), ...Array.from({ length: 300 }, (_, i) => mk('Chats', i)), ...Array.from({ length: 5 }, (_, i) => mk('Commands', i))];
  const out = rankPalette(items, '', Date.now(), 40, { Projects: 8, Chats: 12, Commands: 60 });
  expect(out.filter((i) => i.group === 'Projects')).toHaveLength(8);
  expect(out.filter((i) => i.group === 'Chats')).toHaveLength(12);
  expect(out.filter((i) => i.group === 'Commands')).toHaveLength(5);
  expect(rankPalette(items, 'Chats 29', Date.now(), 40).length).toBeLessThanOrEqual(40);
});

// ticket 539: Labs > Frecency. A row without a score ranks exactly as before.
it('frecency: with no query, a habit orders rows after running and before recency; no score changes nothing', () => {
  const rows = [item({ label: 'new', recency: now - 10 }), item({ label: 'habit', recency: 5, frecency: 6 }), item({ label: 'busy', running: true })];
  expect(rankPalette(rows, '', now, 10).map((i) => i.label)).toEqual(['busy', 'habit', 'new']);
  expect(rankPalette(rows.map(({ frecency: _f, ...r }) => r as PaletteItem), '', now, 10).map((i) => i.label)).toEqual(['busy', 'new', 'habit']);
});

it('frecency: with a query a habit lifts a match a little, but a clearly better match still wins', () => {
  const r = rankPalette([item({ label: 'a long scattered name with i d x apart', frecency: 40 }), item({ label: 'idx' })], 'idx', now, 10);
  expect(r[0]!.label).toBe('idx');
  const tie = rankPalette([item({ label: 'idx-a' }), item({ label: 'idx-b', frecency: 3 })], 'idx', now, 10);
  expect(tie[0]!.label).toBe('idx-b');
});

// ticket 935: one scale for every row; the hint is never searched letter by letter.
describe('ticket 935: matching and order', () => {
  it('ranks the whole name, then its start, then word starts, then inside, then the hint; scattered letters across the hint never match', () => {
    expect(matchScore('pricing', 'Long export finished', 'idx · Export everything to CSV in the background.')).toBeNull();
    expect(matchScore('pricing', 'Yesterday: plan the pricing page')).not.toBeNull();
    expect(matchScore('launch', 'Claude terminals after a restart', 'resume relaunch')).toBeNull();
    const s = (q: string, l: string, h = '') => matchScore(q, l, h)!;
    expect(s('idx', 'idx')).toBeGreaterThan(s('idx', 'idx-site'));
    expect(s('idx', 'idx-site')).toBeGreaterThan(s('site', 'idx-site'));
    expect(s('plan page', 'plan the pricing page')).toBeGreaterThan(s('ricin', 'plan the pricing page'));
    expect(s('ricin', 'plan the pricing page')).toBeGreaterThan(s('billing', 'Fix totals', 'billing-api'));
    expect(s('nwcht', 'New chat')).toBeLessThan(s('billing', 'Fix totals', 'billing-api'));
  });
  it('keeps rows under one heading together, in rank order, so the arrow keys walk the list as drawn', () => {
    const rows = [item({ label: 'a1', group: 'Chats', heading: 'A' }), item({ label: 'cmd', group: 'Commands' }), item({ label: 'b1', group: 'Chats', heading: 'B' }), item({ label: 'a2', group: 'Chats', heading: 'A' })];
    expect(inDrawnOrder(rows).map((r) => r.label)).toEqual(['a1', 'a2', 'cmd', 'b1']);
  });
});

// ticket 1183 (R2-69): ranked by match, matched characters marked, hidden-text-only hits dropped while visible ones exist.
import { matchRanges as ranges } from './palette';
describe('ticket 1183 palette search', () => {
  it('marks the matched characters of a label', () => {
    expect(ranges('check', 'Run the checkout flow')).toEqual([[8, 5]]);
    expect(ranges('rtc', 'Run the checkout')).toEqual([[0, 1], [4, 1], [8, 1]]);
    expect(ranges('zzz', 'Run the checkout')).toEqual([]);
  });
  it('drops rows that matched only hidden text while a row matches what is drawn', () => {
    const base = { group: 'Chats' as const, running: false, recency: 0 };
    const rows = [
      { ...base, id: 'a', label: 'Review the checkout flow' },
      { ...base, id: 'b', label: 'Old scratch notes', match: 'please check this' },
    ] as unknown as Parameters<typeof rankPalette>[0];
    const out = rankPalette(rows, 'check', 0, 10);
    expect(out.map((r) => r.id)).toEqual(['a']);
    expect(out[0]!.marks).toEqual([[11, 5]]);
    // with no visible match the hidden hit stays
    expect(rankPalette([rows[1]!], 'check', 0, 10).map((r) => r.id)).toEqual(['b']);
  });
});

describe('ticket 1327: search hits read as two lines and repeats are one row', () => {
  const hit = (id: string, chatKey: string | undefined, label: string): PaletteItem => item({ id, group: 'Messages', label, ...(chatKey ? { chatKey } : {}) });
  it('a chat is one row in a group: every hit in it joins the first hit, which carries the count', () => {
    const out = oncePerChat([
      hit('1', 'session:a', 'echo: add rate limiting'),
      hit('2', 'session:b', 'a different line'),
      hit('3', 'session:a', 'another line in the first chat'),
      hit('4', 'session:a', 'echo: add rate limiting'),
      hit('5', undefined, 'a memory'),
      hit('6', undefined, 'a memory'),
    ]);
    expect(out.map((r) => [r.id, r.repeats ?? 1])).toEqual([['1', 3], ['2', 1], ['5', 1], ['6', 1]]);
    expect(oncePerChat([])).toEqual([]);
  });
  it('a chat listed under Chats is not listed again under Messages: its hits become a count on its own row', () => {
    const top = [item({ id: 'session:a', group: 'Chats', label: 'Rate limiting', sessionId: 'a' }), item({ id: 'project:p', group: 'Projects', label: 'atlas-api' })];
    const { top: t, hits } = foldHitsIntoChats(top, [hit('1', 'session:a', 'x'), hit('2', 'session:a', 'y'), hit('3', 'session:b', 'z'), hit('4', 'session:b', 'z2'), hit('5', undefined, 'memory')]);
    expect(t.map((r) => [r.id, r.repeats ?? 0])).toEqual([['session:a', 2], ['project:p', 0]]);
    // IDX-1538: the chat's row shows its first matching line under the title.
    const withLine = foldHitsIntoChats(top, [{ ...hit('1', 'session:a', 'x'), snippet: { text: 'add rate limiting', marks: [[4, 4]] } }]);
    expect(withLine.top[0]!.snippet).toEqual({ text: 'add rate limiting', marks: [[4, 4]] });
    // Enter on the chat's row opens the chat at its first match (the first hit's own action), not just the chat.
    const opened: string[] = [];
    const first = { ...hit('1', 'session:a', 'x'), run: () => { opened.push('first match'); } };
    const again = foldHitsIntoChats([{ ...top[0]!, run: () => { opened.push('chat only'); } }], [first, { ...hit('2', 'session:a', 'y'), run: () => { opened.push('second match'); } }]);
    again.top[0]!.run();
    expect(opened).toEqual(['first match']);
    expect(hits.map((r) => [r.id, r.repeats ?? 1])).toEqual([['3', 2], ['5', 1]]);
    // every chat appears at most once in each group
    const keys = hits.map((r) => r.chatKey).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('a title cut from the first message is shown in full, so the row decides where it is cut', () => {
    expect(fullTitle('Write the sync conflict tests for two\u2026', 'Write the sync conflict tests for two devices editing one note.')).toBe('Write the sync conflict tests for two devices editing one note.');
    expect(fullTitle('Write the sync conflict tests for two...', 'Write the sync conflict tests for two devices.\nSecond line')).toBe('Write the sync conflict tests for two devices.');
    expect(fullTitle('Billing page', 'Billing page and more')).toBe('Billing page'); // a whole title is never swapped for the message
    expect(fullTitle('Renamed by hand\u2026', 'Something else entirely')).toBe('Renamed by hand\u2026');
    expect(fullTitle('Long\u2026', `Long ${'x'.repeat(300)}`).length).toBe(160);
  });
  it('chats saved outside the app are headed with the words Settings uses for them', () => {
    const lab = LABS.features.find((f) => f.id === 'chats.started-elsewhere')!;
    expect(headingOf({ group: 'From terminal' })).toBe(lab.name);
    expect(headingOf({ group: 'From terminal' })).toBe('Chats started elsewhere');
    expect(headingOf({ group: 'Messages' })).toBe('Messages');
    expect(headingOf({ group: 'Chats', heading: 'Chats in billing-api' })).toBe('Chats in billing-api');
  });
});

describe('IDX-1538: grouped by kind, capped with Show N more, counted in words', () => {
  it('every row belongs to one filter; Started elsewhere only while its switch is on', () => {
    expect(kindOf({ group: 'Projects', id: 'project:a' }, false)).toBe('projects');
    expect(kindOf({ group: 'Settings', id: 'setting:a' }, false)).toBe('commands');
    expect(kindOf({ group: 'Needs you', id: 'needs-you:a' }, false)).toBe('chats');
    expect(kindOf({ group: 'From terminal', id: 'terminal:a' }, true)).toBe('elsewhere');
    expect(kindOf({ group: 'From terminal', id: 'terminal:a' }, false)).toBe('chats');
    expect(kindOf({ group: 'Messages', id: 'outside:m' }, true)).toBe('elsewhere');
    expect(kindOf({ group: 'Archive', id: 'archived:project:p' }, false)).toBe('projects');
    expect(kindOf({ group: 'Archive', id: 'archived:session:s' }, false)).toBe('chats');
  });
  it('a capped group ends in one Show N more row that opens its filter; an uncapped group is whole', () => {
    const rows = [
      ...Array.from({ length: 11 }, (_, i) => item({ id: `c${i}`, label: `c${i}`, group: 'Chats' })),
      ...Array.from({ length: 3 }, (_, i) => item({ id: `p${i}`, label: `p${i}`, group: 'Projects' })),
      ...Array.from({ length: 4 }, (_, i) => item({ id: `n${i}`, label: `n${i}`, group: 'Needs you' })),
    ];
    const out = capWithMore(rows, { Chats: 8, Projects: 5 }, false);
    expect(out.filter((r) => r.group === 'Chats' && !r.more)).toHaveLength(8);
    const more = out.find((r) => r.more)!;
    expect(more).toMatchObject({ id: 'more:Chats', label: 'Show 3 more', more: 'chats', group: 'Chats' });
    expect(out.indexOf(more)).toBe(8);
    expect(out.filter((r) => r.group === 'Projects')).toHaveLength(3);
    expect(out.filter((r) => r.group === 'Needs you')).toHaveLength(4);
    expect(out.filter((r) => r.more)).toHaveLength(1);
  });
  it('the footer counts what is listed by kind, never the Show more rows', () => {
    const rows = [item({ group: 'Chats', id: 'session:a' }), item({ group: 'Needs you', id: 'needs-you:b' }), item({ group: 'Projects', id: 'project:p' }), item({ group: 'Commands', id: 'cmd:x' }), item({ group: 'Settings', id: 'setting:y' }), item({ group: 'Chats', id: 'more:Chats', more: 'chats' })];
    expect(paletteCounts(rows, false)).toEqual({ chats: 2, projects: 1, commands: 1, settings: 1 });
  });
});
