import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PILL_GLYPH, pillState } from '../chat/ChatStatusPill';
import { DEFAULT_NAV } from '../store/nav';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { GlyphKind } from '../ui';
import { ChatMark } from './marks';
import { rowDot } from './rowDot';
import { Sidebar } from './Sidebar';

/*
 * IDX-1183 (R2A2, step 3): ONE MEANING PER MARK. Each state a chat can be in has exactly one sign, the same in the sidebar rows, the Needs you group, the
 * header pill and the palette; and two states never share a sign. Amber is "needs you" (and its plan-limit sibling) only.
 */
const SIGN = {
  'needs you': 'approval', // the filled amber triangle, whatever it waits for (approval of any risk, a question, a plan, a stuck or failing check)
  limit: 'limit',          // the gauge, amber: the account is at its plan limit
  failed: 'error',         // the red cross
  working: 'running',      // the still ring (one moving mark per view: the live line)
  done: 'done',            // the green check
  idle: null,              // no mark
} as const satisfies Record<string, GlyphKind | null>;

const base = { status: 'idle' as const, attn: { state: 'quiet' as const, reason: null }, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'Could not start' };
const glyphOf = (kind: GlyphKind): string | null => {
  const { container, unmount } = render(<ChatMark kind={kind} label="x" />);
  const g = container.querySelector('[data-glyph]')?.getAttribute('data-glyph') ?? null;
  unmount();
  return g;
};

describe('IDX-1183 (R2A2): every state has one sign (a list row)', () => {
  const needs = (reason: 'approve' | 'answer' | 'stuck' | 'failing', riskGlyph: GlyphKind | null = null) => rowDot({ ...base, status: 'needs_you', attn: { state: 'needs_you', reason }, riskGlyph }).kind;
  it('needs you: the filled triangle for an approval of every risk, a question, a stuck or a failing check', () => {
    for (const kind of [needs('approve'), needs('approve', 'approval-safe'), needs('approve', 'approval-serious'), needs('answer'), needs('stuck'), needs('failing')]) expect(glyphOf(kind), kind).toBe(SIGN['needs you']);
  });
  it('limit, failed, working, done: one sign each; idle has none', () => {
    expect(glyphOf(rowDot({ ...base, limitTip: 'Weekly limit reached' }).kind)).toBe(SIGN.idle); // R3-25: limit is not a per-row mark
    expect(glyphOf(rowDot({ ...base, status: 'error' }).kind)).toBe(SIGN.failed);
    expect(glyphOf(rowDot({ ...base, startFailed: true }).kind)).toBe(SIGN.failed);
    expect(glyphOf(rowDot({ ...base, status: 'working', attn: { state: 'running', reason: null } }).kind)).toBe(SIGN.working);
    expect(glyphOf(rowDot({ ...base, unread: true, attn: { state: 'new_reply', reason: null } }).kind)).toBe(SIGN.done);
    expect(glyphOf(rowDot(base).kind)).toBe(SIGN.idle);
  });
  it('no two states share a sign', () => {
    const signs = Object.values(SIGN).filter((s): s is Exclude<typeof s, null> => s !== null);
    expect(new Set(signs).size).toBe(signs.length);
  });
});

describe('IDX-1183 (R2A2): the header pill wears the same sign as the row', () => {
  it('needs you, failed and limit map to the row signs; working and done show no pill', () => {
    expect(PILL_GLYPH[pillState('needs_you')!]).toBe(SIGN['needs you']);
    expect(PILL_GLYPH[pillState('error')!]).toBe(SIGN.failed);
    expect(PILL_GLYPH[pillState('idle', true)!]).toBe(SIGN.limit);
    expect(pillState('working')).toBeNull();
    expect(pillState('idle')).toBeNull();
    expect(pillState('done')).toBeNull();
  });
});

describe('design v5: a waiting chat wears ONE amber dot in the sidebar, on its own row, and the bell counts it', () => {
  const now = Date.now();
  const state = {
    recentLoad: { status: 'ready' as const, error: null },
    activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' },
    nav: { ...DEFAULT_NAV, expanded: ['p2'] as string[] },
    projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/b' }) },
    sessions: { a: makeSession({ id: 'a', projectId: 'p1', title: 'Quiet', lastEventAt: now }), w: makeSession({ id: 'w', projectId: 'p2', title: 'Run the tests', status: 'needs_you', lastEventAt: now - 1000 }) },
    attention: [makeAttention({ sessionId: 'w', projectId: 'p2', kind: 'permission', since: now - 5000 })],
    permissions: { w: [makePermission({ id: 'r', sessionId: 'w', ts: now - 5000, risk: { level: 'safe', reason: 'Reads files' } })] },
  };
  it('ticket 1563: the waiting chat wears its amber dot on its list row and on its Needs you row; the project row has no glyph; the one count is on the Inbox row', () => {
    renderWithIdx(<Sidebar />, { state });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(nav.querySelectorAll('[data-row-mark-kind="needs"]')).toHaveLength(2);
    expect(nav.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="w"] [data-row-mark-kind="needs"]')).not.toBeNull();
    expect(nav.querySelector('[data-sidebar-section="needs-you"] [data-testid="next-up-toggle"][data-session="w"] [data-row-mark-kind="needs"]')).not.toBeNull();
    const projectRow = nav.querySelector('[data-project-row="p2"]')!;
    expect(projectRow.querySelector('[data-glyph]')).toBeNull();
    expect([...nav.querySelectorAll('[data-nav-count]')].map((e) => e.closest('[data-testid]')?.getAttribute('data-testid'))).toEqual(['nav-inbox']);
    expect(screen.queryByTestId('needs-you-group')).toBeNull();
  });
});
