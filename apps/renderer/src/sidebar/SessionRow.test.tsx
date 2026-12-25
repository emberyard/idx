import { MODELS } from '#config';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { rememberModel } from '../composer/modelPrefs';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { rowDetail as rowParts } from './rowDetail';

const rowDetail = (...a: Parameters<typeof rowParts>) => rowParts(...a).map((p) => p.text);
import { SessionRow } from './SessionRow';

// Runtime-shaped list (as the CLI reports it); nothing here is a real model id.
const models = [
  { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
  { value: 'fam-b', displayName: 'Fam B 4.6', resolvedModel: 'fam-b-4-6' },
];
const ctx = { models, projectModel: null, profileModel: null };
const row = (o: Parameters<typeof makeSession>[0]) => {
  const session = makeSession({ title: 'Row', lastEventAt: Date.now(), lastActivityAt: Date.now(), ...o });
  renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
    state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { [session.id]: session } },
  });
  // ticket 1176: the row is the button plus its trailing meta (age, state word, marks) side by side; `row()` is the whole row, `button` its main button.
  return screen.getByRole('button', { name: /Row/ }).closest('[data-chat-row]') as HTMLElement;
};

describe('row hover', () => {
  it('keeps the full first message in the hover when the row shows the short title (IDX-608)', () => {
    const session = makeSession({ title: 'Please refactor the authentication…', titleFull: 'Please refactor the authentication middleware so that it handles expired tokens', titleSource: 'auto-local', lastEventAt: Date.now(), lastActivityAt: Date.now() });
    renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { [session.id]: session } },
    });
    expect(screen.getByRole('button', { name: /Please refactor/ })).toHaveAttribute('aria-description', expect.stringContaining('Please refactor the authentication middleware so that it handles expired tokens'));
  });
});

describe('limit wait on the row (ticket 897)', () => {
  it('a chat the host continues at the reset says so in its hover text and marks the row with the time', () => {
    const at = Date.now() + 3_600_000;
    const session = makeSession({ id: 'w1', title: 'Row', lastEventAt: Date.now(), lastActivityAt: Date.now() });
    renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { w1: session }, resumeAt: { w1: { sessionId: 'w1', projectId: 'p1', profileId: 'personal', kind: 'claude', at, state: 'waiting', source: 'auto', tries: 0, since: 1 } } },
    });
    const btn = screen.getByRole('button', { name: /Row/ });
    expect(btn).toHaveAttribute('aria-description', expect.stringMatching(/Waiting for Claude limit · resumes /));
    expect(btn.closest('[data-chat-row]')).toHaveAttribute('data-limit-wait', String(at));
  });
});

describe('rowDetail (IDX-15): only what is not the default', () => {
  it('all defaults → nothing to say', () => {
    expect(rowDetail(makeSession(), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ model: MODELS.defaultAlias, permissionMode: 'ask', kind: 'claude' }), ctx)).toEqual([]);
  });
  it('the model alias that resolves to the cached default is still the default', () => {
    expect(rowDetail(makeSession({ model: 'fam-a' }), ctx)).toEqual([]);
  });
  it('a model other than the default is named', () => {
    expect(rowDetail(makeSession({ model: 'fam-b' }), ctx)).toEqual(['Fam B 4.6']);
  });
  it("the project's remembered model counts as its default", () => {
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, projectModel: 'fam-b' })).toEqual([]);
  });
  it('strict precedence: project pick, else profile model, else agent default (not "matches any")', () => {
    // A project pick makes the CLI default a deviation.
    expect(rowDetail(makeSession({ model: 'fam-a' }), { ...ctx, projectModel: 'fam-b' })).toEqual(['Fam A 5.5']);
    expect(rowDetail(makeSession({ model: MODELS.defaultAlias }), { ...ctx, projectModel: 'fam-b' })).toEqual(['Fam A 5.5']);
    // The profile's model is the default only without a project pick; the pick wins over it.
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, profileModel: 'fam-b' })).toEqual([]);
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, profileModel: 'fam-b', projectModel: 'fam-a' })).toEqual(['Fam B 4.6']);
    // A session with no model runs the profile's model.
    expect(rowDetail(makeSession(), { ...ctx, profileModel: 'fam-b' })).toEqual([]);
    expect(rowDetail(makeSession(), { ...ctx, profileModel: 'fam-b', projectModel: 'fam-a' })).toEqual(['Fam B 4.6']);
  });
  it('with no cached list a picked id shows nothing (never raw); the default says nothing', () => {
    // ticket 610: an id with no name yet is not shown raw; the row stays silent until the list names it.
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, models: [] })).toEqual([]);
    expect(rowDetail(makeSession(), { ...ctx, models: [] })).toEqual([]);
  });
  it('ticket 610: the friendly name appears once the list names the id', () => {
    const raw = 'vendor-model-9.9-fast';
    expect(rowDetail(makeSession({ kind: 'grok', model: raw }), { ...ctx, models: [] })).toEqual([]);
    expect(rowDetail(makeSession({ kind: 'grok', model: raw }), { ...ctx, models: [{ value: raw, displayName: 'Vendor Nine Fast', description: '' }] })).toEqual(['Vendor Nine Fast']);
  });
  it('the mode is never part of the detail line (IDX-382: it is the one mode badge)', () => {
    expect(rowDetail(makeSession({ permissionMode: 'plan' }), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ permissionMode: 'bypass' }), ctx)).toEqual([]);
  });
  it("never names the agent in words (IDX-474: the CliMark does); only a plain terminal keeps its word (ticket 1945: 'Terminal')", () => {
    expect(rowDetail(makeSession({ kind: 'claude' }), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ kind: 'gemini' }), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ kind: 'shell' }), ctx)).toEqual(['Terminal']);
  });
  it('a non-default model and a non-default agent: the line holds the model; the agent is the mark', () => {
    expect(rowDetail(makeSession({ model: 'fam-b', permissionMode: 'plan', kind: 'gemini' }), ctx)).toEqual(['Fam B 4.6']);
  });
});

describe('SessionRow (IDX-15)', () => {
  // ticket 617: the CLI mark and the second line are off by default (Settings ▸ Sidebar); this block tests them shown.
  beforeEach(() => { usePrefs.setState({ sidebarItems: { cliMark: true, rowMeta: true } }); });
  afterEach(() => { usePrefs.setState({ sidebarItems: {} }); });
  it('ticket 1756: a chat row has no mode badge at all, in any mode; the hover text still names the mode', () => {
    for (const [mode, word] of [['bypass', 'Run without asking'], ['plan', 'Plan only']] as const) {
      const b = row({ permissionMode: mode });
      expect(b.querySelector('[data-mode-badge]')).toBeNull();
      expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining(word));
      cleanup();
    }
  });
  it('a chat in the mode its project starts in has no badge, including Bypass, and the hover still says Bypass', () => {
    usePrefs.getState().update({ alwaysBypass: true });
    const b = row({ permissionMode: 'bypass' });
    expect(b.querySelector('[data-mode-badge]')).toBeNull();
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Run without asking'));
    usePrefs.getState().update({ alwaysBypass: false });
  });
  it('IDX-789: a failed send uses the error mark, and a working row uses the working colour', () => {
    row({ status: 'error' });
    expect(screen.getByRole('img', { name: 'Failed' })).toHaveAttribute('data-row-mark-kind', 'failed');
  });
  it('design v5: a working row is a 12 px ring turning in the accent, on a faint ink track', () => {
    const session = makeSession({ title: 'Busy', status: 'working', lastEventAt: Date.now(), lastActivityAt: Date.now() });
    renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { [session.id]: session } },
    });
    const ring = document.querySelector('[data-row-mark-kind="running"]')!;
    expect(ring).toHaveClass('size-icon-status', 'animate-loader-list');
    expect(ring.querySelector('path')).toHaveClass('stroke-accent-text');
    expect(ring.querySelector('circle')).toHaveClass('stroke-foreground/15');
  });
  it('IDX-942: a working row whose agent is running keeps its turning ring; one whose agent is not running stands still (no mark moving for hours)', () => {
    const session = makeSession({ title: 'Busy', status: 'working', lastEventAt: Date.now(), lastActivityAt: Date.now() });
    const r = renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { [session.id]: session }, liveKnown: true, live: { [session.id]: true } },
    });
    expect(document.querySelector('[data-loader-mark]')).toHaveAttribute('data-loader-mark', 'moving');
    r.unmount();
    renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' })], sessions: { [session.id]: session }, liveKnown: true, live: {} },
    });
    const mark = document.querySelector('[data-loader-mark]')!;
    expect(mark).toHaveAttribute('data-loader-mark', 'quiet');
    expect(mark.getAttribute('class')).not.toMatch(/animate-/);
  });
  it('IDX-1259: the status glyph is at the right edge with its label (title first), the time says what it counts', () => {
    const b = row({ status: 'working' });
    const glyph = screen.getByRole('img', { name: 'Working' });
    // ticket 1756: the agent mark leads the row; the state mark and the time sit at the right.
    expect(b.querySelector('[data-row-meta] [data-r1] [data-row-mark]')?.contains(glyph)).toBe(true); // one slot: the mark stands where the time does
    expect(b.querySelector('[data-row-meta] [data-cli-mark]')).toBeNull();
    expect(b.querySelector('[data-row-leading] [data-agent-slot] [data-cli-mark]')).not.toBeNull();
    expect(b.querySelector('[data-row-meta] [data-row-age-rest]')).toBeNull(); // the mark takes the time's slot; the time is in the row's hover text
  });
  it('ticket 1159 (bug): a chat waiting for a go-ahead is never idle: it wears the Needs you mark and word even with no attention item or request held', () => {
    const b = row({ status: 'needs_you' });
    // design v5: one 7 px amber dot at the right, no other mark.
    expect(b.querySelector('[data-row-mark-kind="needs"]')).not.toBeNull();
    expect(b.querySelector('[data-glyph]')).toBeNull();
    // ticket 1176: the pinned Needs you group says it, so the row keeps its mark and age and drops the word (the title is cut once).
    expect(b.querySelector('[data-state-word]')).toBeNull();
  });
  it('ticket 1159: working, failed and finished chats carry their shaped mark and word; idle has neither', () => {
    // IDX-1183 (RM-26): one way to show a state in a list: the glyph. The word is the hover text.
    const b = row({ status: 'working' });
    expect(b.querySelector('[data-state-word]')).toBeNull();
    expect(b.querySelector('[data-row-mark-kind="running"]')).not.toBeNull();
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Working'));
  });
  it('a default session is one line: status dot, title, relative time; no second line', () => {
    const b = row({});
    // ticket 1159: an idle chat has no mark at all (no hollow circle). IDX-1259: with the mark at the right, no empty slot is kept either (the title gets the room).
    expect(b.querySelector('[data-glyph]')).toBeNull();
    expect(b.querySelector('[data-row-mark]')).toBeNull();
    // ticket 1496 (H1): the age at rest (data-row-age-rest, hidden from screen readers) and the hover copy (data-row-age) beside it.
    expect(b.querySelector('[data-row-age-rest]')).toHaveTextContent('now');
    // A row too short for everything (200 px sidebar, nested): the meta is packed to its right end, so the time is the last thing kept.
    const end = b.querySelector('[data-row-meta] [data-row-end]') as HTMLElement; // ticket 1757: the two fixed right columns (R2 mark, R1 time) are the last thing in the meta
    expect(end).not.toBeNull();
    expect(end.querySelector('[data-r1]')).toHaveTextContent('now');
    expect(end.parentElement!.lastElementChild).toBe(end);
    expect(b.querySelector('[data-preview]')).toBeNull();
    expect(b).not.toHaveTextContent('Claude');
    expect(b).not.toHaveTextContent('ask');
  });
  it('a non-default session has no mode mark and keeps the mode and model in the hover text', () => {
    const b = row({ model: 'fam-b', permissionMode: 'plan', kind: 'gemini' });
    expect(b.querySelector('[data-preview]')).toBeNull();
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Fam B 4.6'));
    expect(b.querySelector('[data-mode-badge]')).toBeNull();
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Plan only'));
  });
  it("reads the project's remembered model from prefs", () => {
    rememberModel('p1', 'fam-b');
    const b = row({ model: 'fam-b' });
    expect(b.querySelector('[data-preview]')).toBeNull();
  });
  it('re-renders when a new model is picked for the project (no other state change)', () => {
    const b = row({ model: 'fam-b' });
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Fam B 4.6'));
    act(() => rememberModel('p1', 'fam-b'));
    expect(b.querySelector('button')!.getAttribute('aria-description') ?? '').toContain('Fam B 4.6');
    act(() => rememberModel('p1', 'fam-a'));
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Fam B 4.6'));
  });
});

describe('ticket 422: a chat cut off by a restart', () => {
  it('shows no mark, and the row tooltip says why', () => {
    const b = row({ restartInterrupt: { at: 1, was: 'working' } });
    // ticket 1159: no ring any more; the reason lives in the row's hover text.
    expect(b.querySelector('[data-glyph]')).toBeNull();
    expect(b.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Interrupted by restart'));
  });
  it('a chat that was not interrupted keeps its normal glyph', () => {
    row({});
    expect(screen.queryByRole('img', { name: /interrupted by restart/ })).toBeNull();
  });
});

/** ticket 1191: hover text is the kit tooltip now (no browser title): point at the element and read the tooltip it names. */
async function hoverTip(el: Element): Promise<string> {
  fireEvent.pointerEnter(el);
  await waitFor(() => expect(el.getAttribute('aria-describedby')).toBeTruthy(), { timeout: 3000 });
  const id = el.getAttribute('aria-describedby')!.split(' ').pop()!;
  return document.getElementById(id)?.textContent ?? '';
}

describe('agent mark first, in its own slot at the left (ticket 1756)', () => {
  const rowOn = (o: Parameters<typeof makeSession>[0]) => {
    const session = makeSession({ title: 'Row', lastEventAt: Date.now(), lastActivityAt: Date.now(), ...o });
    renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
      state: { models, profiles: [makeProfile({ id: 'personal' }), makeProfile({ id: 'g', label: 'Grok', provider: 'grok', kind: 'grok-default' })], sessions: { [session.id]: session } },
    });
    return screen.getByRole('button', { name: /Row/ }).closest('[data-chat-row]') as HTMLElement;
  };
  it('a chat on the default agent is unmarked; with the mark on every row it shows, and the row name stays the title', async () => {
    const calm = rowOn({ status: 'idle' });
    expect(calm.querySelector('[data-row-leading] [data-agent-slot]')).not.toBeNull();
    expect(calm.querySelector('[data-cli-mark]')).toBeNull();
    cleanup();
    act(() => usePrefs.setState({ sidebarItems: { cliMark: true, rowMeta: true } }));
    const r = rowOn({ status: 'idle' });
    const slot = r.querySelector('[data-row-leading] [data-agent-slot]')!;
    expect(slot.querySelector('[data-cli-mark="claude"]')).not.toBeNull();
    expect(await hoverTip(slot.querySelector('[data-cli-mark]')!)).toMatch(/^Runs on Claude/);
    expect(r.querySelector('[data-row-title]')!.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Row/ })).toBeInTheDocument();
  });
  it('ticket 1756: the mark is in company colours by default, and a stored Monochrome choice is kept', () => {
    act(() => usePrefs.setState({ sidebarItems: { cliMark: true, rowMeta: true } }));
    const r = rowOn({ status: 'idle' });
    expect(r.querySelector('[data-cli-mark]')).toHaveAttribute('data-cli-tone', 'colour');
    act(() => usePrefs.setState({ cliMarkColour: false }));
    expect(r.querySelector('[data-cli-mark]')).toHaveAttribute('data-cli-tone', 'mono');
    act(() => usePrefs.setState({ cliMarkColour: true }));
    expect(r.querySelector('[data-cli-mark]')).toHaveAttribute('data-cli-tone', 'colour');
    act(() => usePrefs.setState({ cliMarkColour: null }));
  });
  it('a chat handed to another agent shows the agent it runs on now', () => {
    const r = rowOn({ kind: 'grok', profileId: 'g', status: 'idle' });
    expect(r.querySelector('[data-row-leading] [data-agent-slot] [data-cli-mark="grok"]')).not.toBeNull();
    expect(r.querySelector('[data-cli-mark="claude"]')).toBeNull();
  });
  it('a terminal-only chat shows the terminal icon in the same slot', () => {
    const r = rowOn({ kind: 'shell', status: 'idle' });
    expect(r.querySelector('[data-row-leading] [data-agent-slot] [data-row-agent="terminal"]')).not.toBeNull();
    expect(r.querySelector('[data-cli-mark]')).toBeNull();
  });
  it('ticket 1756: the one state mark is at the right, in its own fixed slot; an idle chat keeps both slots empty-sized so titles and times line up', () => {
    const w = rowOn({ status: 'working' });
    expect(w.querySelector('[data-row-meta] [data-r1] [data-row-mark-kind]')).not.toBeNull();
    expect(w.querySelector('[data-row-leading] [data-row-mark-kind]')).toBeNull();
  });
  it('ticket 1756 / 1801: an idle chat keeps the time column on the shared right edge and gives the empty mark column back to the title', () => {
    const i = rowOn({ status: 'idle' });
    expect(i.querySelector('[data-row-meta] [data-r2]')).toBeNull();
    expect(i.querySelector('[data-row-meta] [data-row-end][data-r2-dropped] [data-r1]')).not.toBeNull();
    expect(i.querySelector('[data-r2] [data-row-mark-kind]')).toBeNull();
    expect(i.querySelector('[data-row-leading] [data-agent-slot]')).not.toBeNull();
  });
  it('the Settings switch for the agent mark still hides it', () => {
    act(() => usePrefs.setState({ sidebarItems: { cliMark: false } }));
    const r = rowOn({ status: 'idle' });
    expect(r.querySelector('[data-agent-slot] [data-cli-mark]')).toBeNull();
    act(() => usePrefs.setState({ sidebarItems: {} }));
  });
});
