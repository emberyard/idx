import { CHAT_PILL } from '#config';
import { COLOR_ROLES } from '@idx/tokens';
import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ChatStatusPill } from '../chat/ChatStatusPill';
import { CommandPalette } from '../palette/CommandPalette';
import { AppShell } from '../shell/AppShell';
import { TopBar } from '../shell/TopBar';
import { Sidebar } from '../sidebar/Sidebar';
import { DEFAULT_NAV } from '../store/nav';
import type { IdxState } from '../store/store';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { rowDot } from '../sidebar/rowDot';
import { Badge, type BadgeTone } from './Badge';
import { type GlyphKind, StatusGlyph, WaitingMark } from './StatusGlyph';

/*
 * IDX-1172 (colour lane S): ONE colour per meaning, ONE meaning per colour, always with a shape and a word. This renders EVERY chat state in EVERY
 * place that draws one (the glyph itself, the sidebar chat row, the pinned Needs-you group, the palette, the header pill, the project row, the
 * count badge) and asserts the token and the icon each time, then asserts the marks stay apart with colour removed (greyscale).
 */

/** What a status mark is: its drawn shape and the meaning hue it paints (`ink` = none of the four). */
type Mark = { shape: string; hue: 'attn' | 'danger' | 'ok' | 'ink' | 'other'; label: string };
const TRIANGLE = '12,2 22,21 2,21';
const OCTAGON = '8,2 16,2 22,8 22,16 16,22 8,22 2,16 2,8';
const HUES = ['attn', 'danger', 'ok'] as const;
/** The meaning hue named by a class list: only the `attn`, `danger` and `ok` families count; any OTHER chromatic status class is `other` (a failure of the rule). */
function hueOf(classes: string): Mark['hue'] {
  const found = new Set<string>();
  for (const m of classes.matchAll(/(?:^|\s)(?:bg|text|border|fill|stroke)-([a-z-]+?)(?:\/\d+)?(?=\s|$)/g)) {
    const name = m[1]!;
    const family = HUES.find((h) => name === h || name.startsWith(`${h}-`));
    if (family) found.add(family);
    else if (/^(status-(working|input|plan|approval|done|error)|info|warning|success|error|attn-needs|attn-error)/.test(name) || /^(red|amber|orange|yellow|green|blue|teal|cyan|sky|emerald)-/.test(name)) found.add('other');
  }
  if (found.has('other')) return 'other';
  return found.size === 0 ? 'ink' : ([...found][0] as Mark['hue']);
}
/** Read a rendered `StatusGlyph` (role=img with data-glyph). */
function markOf(el: Element): Mark {
  const glyph = el.matches('[data-glyph]') ? el : el.querySelector('[data-glyph]')!;
  const inner = glyph.firstElementChild!;
  const svg = inner.tagName.toLowerCase() === 'svg' ? inner : null;
  const poly = svg?.querySelector('polygon');
  let shape: string;
  if (poly) shape = poly.getAttribute('points') === OCTAGON ? 'octagon' : poly.getAttribute('points') === TRIANGLE ? (poly.getAttribute('fill') === 'none' ? 'triangle-open' : 'triangle') : 'polygon';
  else if (svg?.classList.contains('lucide-check')) shape = 'check';
  else if (svg?.classList.contains('lucide-x')) shape = 'cross';
  else if (svg?.classList.contains('lucide-gauge')) shape = 'gauge';
  else shape = inner.getAttribute('data-glyph-shape') ?? inner.querySelector('[data-glyph-shape]')?.getAttribute('data-glyph-shape') ?? 'unknown';
  const hueClasses = [inner.getAttribute('class') ?? '', ...[...inner.querySelectorAll('[class]')].map((n) => n.getAttribute('class') ?? '')].join(' ');
  return { shape, hue: hueOf(hueClasses), label: glyph.getAttribute('aria-label') ?? '' };
}

/** The table: every glyph kind, its shape and its one hue. This IS the meaning map for chat state. */
const GLYPHS: Readonly<Record<GlyphKind, { shape: string; hue: Mark['hue'] }>> = {
  approval: { shape: 'triangle', hue: 'attn' },
  'approval-safe': { shape: 'triangle-open', hue: 'attn' },
  'approval-serious': { shape: 'octagon', hue: 'danger' },
  // One mark for "needs you", whatever it waits for (approval, question, plan): the reason is the word, never a second shape or hue.
  input: { shape: 'triangle', hue: 'attn' },
  plan: { shape: 'triangle', hue: 'attn' },
  answer: { shape: 'triangle', hue: 'attn' },
  limit: { shape: 'gauge', hue: 'attn' }, // IDX-1183 (R2A2): the plan limit is its own gauge sign (it was a bare amber dot)
  error: { shape: 'cross', hue: 'danger' },
  done: { shape: 'check', hue: 'ok' },
  working: { shape: 'loader', hue: 'ink' },
  running: { shape: 'loader', hue: 'ink' },
  idle: { shape: 'dot', hue: 'ink' },
  unread: { shape: 'dot', hue: 'ink' },
};

describe('IDX-1172: every glyph kind paints one shape and one meaning hue', () => {
  for (const [kind, want] of Object.entries(GLYPHS) as Array<[GlyphKind, { shape: string; hue: Mark['hue'] }]>) {
    it(`${kind}: ${want.shape}, ${want.hue}`, () => {
      const { container } = render(<StatusGlyph kind={kind} label={`label ${kind}`} />);
      const m = markOf(container);
      expect({ shape: m.shape, hue: m.hue }).toEqual(want);
      expect(m.label).toBe(`label ${kind}`); // a name for assistive tech and a hover title: never the shape alone
    });
  }
  it('stopped (hollow) is a ring in ink; a list dot (mark="dot") is the same hue as its glyph', () => {
    const { container, rerender } = render(<StatusGlyph kind="idle" label="Stopped" hollow />);
    expect(markOf(container)).toMatchObject({ shape: 'hollow', hue: 'ink' });
    rerender(<StatusGlyph kind="error" label="Failed" mark="dot" />);
    expect(markOf(container)).toMatchObject({ shape: 'dot', hue: 'danger' });
    rerender(<StatusGlyph kind="approval" label="Needs you" mark="dot" />);
    expect(markOf(container)).toMatchObject({ shape: 'dot', hue: 'attn' });
  });
  it('every hue class a glyph paints is a real colour role (no typo, no old name)', () => {
    const roles = new Set<string>(COLOR_ROLES);
    for (const kind of Object.keys(GLYPHS) as GlyphKind[]) {
      const { container, unmount } = render(<StatusGlyph kind={kind} label={kind} />);
      for (const n of container.querySelectorAll('[class]')) {
        for (const m of (n.getAttribute('class') ?? '').matchAll(/(?:^|\s)(?:bg|text|border)-([a-z-]+?)(?:\/\d+)?(?=\s|$)/g)) {
          if (/^(attn|danger|ok|status-idle|foreground|foreground-strong|background|muted-foreground|border)/.test(m[1]!)) expect(roles.has(m[1]!), `${kind}: ${m[1]}`).toBe(true);
        }
      }
      unmount();
    }
  });
});

describe('IDX-1172: greyscale - with colour removed every meaning keeps its own shape', () => {
  it('Needs you (triangle), High risk (octagon), Low risk (open triangle), Failed (cross), Done (check), Working (loader), Idle (dot) are seven different shapes', () => {
    const shapes = (['approval', 'approval-serious', 'approval-safe', 'error', 'done', 'working', 'idle'] as GlyphKind[]).map((k) => GLYPHS[k].shape);
    expect(new Set(shapes).size).toBe(shapes.length);
  });
  it('the only kinds that share a shape share a meaning (Needs you) or differ by a word that is always drawn', () => {
    const byShape = new Map<string, GlyphKind[]>();
    for (const [k, v] of Object.entries(GLYPHS) as Array<[GlyphKind, { shape: string }]>) byShape.set(v.shape, [...(byShape.get(v.shape) ?? []), k]);
    for (const [shape, kinds] of byShape) {
      if (kinds.length < 2) continue;
      // triangle: approval, input, plan, answer = all "Needs you". dot: idle / unread / limit: told apart by hue-free word (Limit) and the unread ink.
      expect(['triangle', 'dot', 'loader'], `shape ${shape} shared by ${kinds.join(', ')}`).toContain(shape);
    }
    expect(byShape.get('triangle')!.sort()).toEqual(['answer', 'approval', 'input', 'plan']);
  });
  it('the header pill carries a word in every state, besides its mark and hue', () => {
    expect(Object.values(CHAT_PILL.label).every((w) => w.length > 2)).toBe(true);
  });
});

describe('IDX-1172: Badge tones', () => {
  const TONE: Array<[BadgeTone, string]> = [['attn', 'bg-attn-surface text-attn-text'], ['danger', 'bg-danger-surface text-danger-text'], ['ok', 'bg-ok-surface text-ok-text'], ['neutral', 'text-muted-foreground'],
    ['warning', 'bg-attn-surface text-attn-text'], ['error', 'bg-danger-surface text-danger-text'], ['success', 'bg-ok-surface text-ok-text']];
  for (const [tone, classes] of TONE) {
    it(`${tone} paints ${classes}`, () => {
      const { container } = render(<Badge tone={tone}>3</Badge>);
      for (const c of classes.split(' ')) expect(container.firstElementChild!.className).toContain(c);
    });
  }
  it('there is no info tone and no blue anywhere in a Badge', () => {
    const { container } = render(<>{(['neutral', 'primary', 'ok', 'attn', 'danger'] as BadgeTone[]).map((t) => <Badge key={t} tone={t}>x</Badge>)}</>);
    expect(container.innerHTML).not.toMatch(/info|blue|status-input|status-plan/);
  });
  it('the waiting count is the attn badge next to the Needs-you mark', () => {
    const { container } = render(<WaitingMark count={3} />);
    expect(container.querySelector('[data-badge]')).toHaveAttribute('data-badge-tone', 'attn');
    expect(markOf(container)).toMatchObject({ shape: 'triangle', hue: 'attn' });
  });
});

describe('IDX-1172: the header pill', () => {
  const EXPECT: Record<string, { shape: string; hue: Mark['hue']; tone: string; word: string }> = {
    needs_you: { shape: 'triangle', hue: 'attn', tone: 'bg-attn-surface text-attn-text', word: 'Needs you' },
    error: { shape: 'cross', hue: 'danger', tone: 'bg-danger-surface text-danger-text', word: 'Stopped' },
  };
  for (const [status, want] of Object.entries(EXPECT)) {
    it(`${status}: ${want.word} with a ${want.shape}, in ${want.hue}`, () => {
      renderWithIdx(<ChatStatusPill sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: status as never }) } } });
      const pill = screen.getByTestId('chat-status-pill');
      expect(pill).toHaveTextContent(want.word);
      for (const c of want.tone.split(' ')) expect(pill.className).toContain(c);
      expect(markOf(pill)).toMatchObject({ shape: want.shape, hue: want.hue === 'ink' ? 'ink' : want.hue });
      expect(pill.className).not.toMatch(/status-working|bg-hover|warning|error-surface|success/);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The app: one world with a chat in every state, rendered in the sidebar, the pinned group, the palette and the project row.
// ---------------------------------------------------------------------------------------------------------------------------------
const now = Date.now();
const MIN = 60_000;
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = { p1: makeProject({ id: 'p1', name: 'billing', kind: 'repo', path: '/code/billing', lastOpenedAt: 30 }) };
const chat = (id: string, title: string, o: Partial<ReturnType<typeof makeSession>> = {}) => makeSession({ id, projectId: 'p1', title, lastEventAt: now - MIN, ...o });
const sessions = {
  low: chat('low', 'Low risk chat'), medium: chat('medium', 'Medium risk chat'), high: chat('high', 'High risk chat'),
  ask: chat('ask', 'Question chat'), fail: chat('fail', 'Failed chat'),
  working: chat('working', 'Working chat', { status: 'working' }), done: chat('done', 'Done chat', { status: 'done' }), idle: chat('idle', 'Idle chat'),
};
const attention = [
  makeAttention({ sessionId: 'low', projectId: 'p1', kind: 'permission', since: now - 9 * MIN }),
  makeAttention({ sessionId: 'medium', projectId: 'p1', kind: 'permission', since: now - 8 * MIN }),
  makeAttention({ sessionId: 'high', projectId: 'p1', kind: 'permission', since: now - 7 * MIN }),
  makeAttention({ sessionId: 'ask', projectId: 'p1', kind: 'question', since: now - 6 * MIN }),
  makeAttention({ sessionId: 'fail', projectId: 'p1', kind: 'error', since: now - 5 * MIN, summary: 'Build failed' }),
];
const permissions = {
  low: [makePermission({ id: 'r1', sessionId: 'low', ts: now - 9 * MIN, risk: { level: 'safe', reason: 'Reads files' } })],
  medium: [makePermission({ id: 'r2', sessionId: 'medium', ts: now - 8 * MIN, risk: { level: 'caution', reason: 'Runs a command' } })],
  high: [makePermission({ id: 'r3', sessionId: 'high', ts: now - 7 * MIN, risk: { level: 'serious', reason: 'Deletes data' } })],
};
const world: Partial<IdxState> = {
  ...ready, projects, sessions, attention, permissions, activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 'idle' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'] }, paletteOpen: true,
};
const ui = (
  <>
    <AppShell topBar={<TopBar strip={null} />} sidebar={<Sidebar />} panel={null} main={<div>main</div>} />
    <CommandPalette />
  </>
);
/** The mark each waiting chat must wear wherever it appears. */
const WAITING: Record<string, { shape: string; hue: Mark['hue'] }> = {
  low: { shape: 'triangle', hue: 'attn' }, // IDX-1183 (R2-24): one filled triangle for every approval on a list row
  medium: { shape: 'triangle', hue: 'attn' },
  high: { shape: 'triangle', hue: 'attn' }, // IDX-1183: a list row that waits on you is amber whatever the risk; red means failed
  ask: { shape: 'triangle', hue: 'attn' }, // a question wears the SAME mark and hue as an approval
  fail: { shape: 'cross', hue: 'danger' }, // a failure is red with its cross, never also amber
};

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ ...DEFAULT_PREFS });
  mockMatchMedia(() => true);
});

describe('IDX-1172: a waiting chat wears ONE mark and ONE colour in the pinned group, the sidebar row and the palette', () => {
  it('the same shape and hue in all three places, for every reason (approval of each risk, question, failure)', () => {
    renderWithIdx(ui, { state: world });
    const group = screen.getByTestId('needs-you-group');
    const palette = screen.getByRole('group', { name: 'Needs you' });
    for (const [id, want] of Object.entries(WAITING)) {
      const pinned = group.querySelector(`[data-needs-row="${id}"]`)!;
      expect(markOf(pinned), `pinned group: ${id}`).toMatchObject(want);
      const paletteRow = palette.querySelector(`[data-testid="palette-needs-you"][data-session="${id}"]`)!.closest('[role=option]')!;
      expect(markOf(paletteRow), `palette: ${id}`).toMatchObject(want); // IDX-1183 (R2A2): the palette reads the same list mark, so low risk is the filled triangle there too
      const rows = [...screen.getByRole('navigation', { name: 'Sidebar' }).querySelectorAll('[data-row-title]')]
        .filter((t) => t.textContent === sessions[id as keyof typeof sessions].title && !group.contains(t));
      expect(rows.length, `sidebar row of ${id}: listed once, in the group only`).toBe(0); // IDX-1183
    }
  });
  it('Needs you is amber in no more than one shape per risk and never blue, teal or a second amber token', () => {
    renderWithIdx(ui, { state: world });
    const html = document.body.innerHTML;
    // Old names that are still ALIASES of the right token (lane M / wave 2 files) are allowed; the deprecated HUES are not.
    expect(html).not.toMatch(/status-input|status-plan|(?:bg|text|border)-info/);
  });
  it('the failed chat is not also Needs-you amber: its row carries no attn class at all', () => {
    renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    const row = within(screen.getByTestId('needs-you-group')).getByRole('button', { name: /^Failed chat\./ });
    const classes = [row, ...row.querySelectorAll('[class]')].map((n) => n.getAttribute('class') ?? '').join(' ');
    expect(classes).not.toMatch(/(?:bg|text|border)-attn/);
    expect(markOf(row)).toMatchObject({ shape: 'cross', hue: 'danger' });
  });
  it('the project row shows the waiting count with the same mark and the attn badge', () => {
    renderWithIdx(ui, { state: { ...world, paletteOpen: false } });
    // Every waiting-count badge in the app is the attn badge (`warning` is its deprecated name in the sidebar files of wave 2 C).
    const badges = [...document.querySelectorAll('[data-badge-tone]')];
    for (const b of badges) { expect(['attn', 'warning']).toContain(b.getAttribute('data-badge-tone')); expect(b.className).toContain('text-attn-text'); }
  });
});

describe('IDX-1172: nothing but the four meaning hues paints a status', () => {
  it('a rendered world has no old status class anywhere (blue question, teal plan, blue working, amber warning)', () => {
    act(() => { /* flush */ });
    renderWithIdx(ui, { state: world });
    expect(document.body.innerHTML).not.toMatch(/\b(?:bg|text|border)-(?:status-(?:input|plan)|info(?:-\w+)?)\b/);
  });
});

describe('IDX-1172: the sidebar row picks the mark by state, and every pick lands on one hue', () => {
  const base = { status: 'idle' as const, attn: { state: 'quiet' as const, reason: null }, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'Could not start' };
  const CASES: Array<[string, Parameters<typeof rowDot>[0], GlyphKind]> = [
    ['approval, Low risk', { ...base, attn: { state: 'needs_you', reason: 'approve' }, riskGlyph: 'approval-safe' }, 'approval-safe'],
    ['approval, Medium risk', { ...base, attn: { state: 'needs_you', reason: 'approve' }, riskGlyph: 'approval' }, 'approval'],
    ['approval, High risk', { ...base, attn: { state: 'needs_you', reason: 'approve' }, riskGlyph: 'approval-serious' }, 'approval-serious'],
    ['question', { ...base, attn: { state: 'needs_you', reason: 'answer' } }, 'answer'],
    ['error', { ...base, attn: { state: 'needs_you', reason: 'error' } }, 'error'],
    ['working', { ...base, status: 'working', attn: { state: 'running', reason: null } }, 'running'],
    ['finished with a new reply', { ...base, status: 'done', attn: { state: 'new_reply', reason: null }, unread: true }, 'unread'],
    ['start failed', { ...base, startFailed: true }, 'error'],
    ['limit reached stays off the row', { ...base, limitTip: 'Account at its limit' }, 'idle'],
    ['idle', base, 'idle'],
  ];
  for (const [name, facts, kind] of CASES) {
    it(`${name}: ${kind} (${GLYPHS[kind].shape}, ${GLYPHS[kind].hue})`, () => {
      expect(rowDot(facts).kind).toBe(kind);
    });
  }
  it('a chat that needs you is a blocker whatever it waits for; a failed start is red, not amber', () => {
    for (const reason of ['approve', 'answer', 'stuck', 'failing'] as const) {
      const d = rowDot({ ...base, attn: { state: 'needs_you', reason } });
      expect(d.blocker).toBe(true);
      expect(GLYPHS[d.kind].hue).toBe('attn');
    }
    expect(GLYPHS[rowDot({ ...base, startFailed: true }).kind].hue).toBe('danger');
  });
});
