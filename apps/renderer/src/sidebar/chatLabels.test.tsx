import { labelsMatch, splitLabelFilters } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { labelsMeta } from './aboutLine';
import { Sidebar } from './Sidebar';

/* IDX-702 (C1): rule-read labels on the sidebar row, the header chips and the ⌘K filters. */
const now = Date.now();
const LABELS = { ticket: 'IDX-123', branch: 'feat/IDX-123-sidebar', areas: ['apps/host'], cli: 'claude', pr: 9, did: { files: 7, add: 210, del: 40 } };

describe('pure helpers', () => {
  it('the labels part of the row line: the did line, and the ticket only when line 1 lacks it', () => {
    expect(labelsMeta({ labels: LABELS }, 'Tidy the sidebar')).toBe('IDX-123 · 7 files · +210 −40 · PR #9');
    expect(labelsMeta({ labels: LABELS }, 'IDX-123 · Tidy')).toBe('7 files · +210 −40 · PR #9');
    expect(labelsMeta({ labels: { cli: 'claude' } }, 'x')).toBe('');
    expect(labelsMeta({}, 'x')).toBe('');
  });
  it('label: and ticket: words split off the query and match', () => {
    const f = splitLabelFilters('fix ticket:idx-12 label:"apps/host" label:claude sidebar');
    expect(f).toEqual({ text: 'fix sidebar', labels: ['apps/host', 'claude'], tickets: ['idx-12'] });
    expect(labelsMatch(LABELS, f)).toBe(true);
    expect(labelsMatch(LABELS, splitLabelFilters('ticket:other'))).toBe(false);
    expect(labelsMatch(LABELS, splitLabelFilters('label:pr9'))).toBe(true);
    expect(labelsMatch(undefined, splitLabelFilters('label:x'))).toBe(false);
    expect(labelsMatch(undefined, splitLabelFilters('plain words'))).toBe(true);
  });
});

describe('sidebar row', () => {
  beforeEach(() => {
    mockMatchMedia(() => true);
    usePrefs.setState({ turnMarks: {}, chatAboutLine: null, chatAboutChars: null, sidebarItems: { cliMark: true, rowMeta: true } });
  });
  const st = () => ({
    activeProjectId: 'p1', windowProjectIds: ['p1'],
    projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
    sessionsLoad: { p1: { status: 'ready' as const, error: null } },
    activeSessionByProject: { p1: 'a' },
    nav: { ...DEFAULT_NAV, expanded: ['p1'] },
    sessions: {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'IDX-123 · Tidy the sidebar', titleSource: 'auto-local', status: 'idle', lastEventAt: now, providerSessionId: 'pa', labels: LABELS }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'My own name', titleSource: 'user', status: 'idle', lastEventAt: now - 1000, providerSessionId: 'pb', labels: LABELS }),
    },
    messages: {
      a: [makeMessage({ id: 'a0', sessionId: 'a', role: 'user', ts: now - 10, parts: [textPart('Tidy the sidebar')] })],
      b: [makeMessage({ id: 'b0', sessionId: 'b', role: 'user', ts: now - 10, parts: [textPart('Plan the billing work')] })],
    },
  });
  it('the did line is the row hover text (a row is one line, ticket 1159); an automatic line 1 carries the ticket, a name you gave does not', () => {
    renderWithIdx(<Sidebar />, { state: st() });
    const auto = document.querySelector('[data-chat-row="a"]')!;
    expect(auto.querySelector('[data-preview]')).toBeNull();
    expect(auto.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('7 files · +210 −40 · PR #9'));
    expect(auto).toHaveTextContent('IDX-123 · Tidy the sidebar');
    const named = document.querySelector('[data-chat-row="b"]')!;
    expect(named).toHaveTextContent('My own name');
    expect(named).not.toHaveTextContent(/^IDX-123 · My own name/);
    expect(named.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('IDX-123 · 7 files'));
  });
  it('a narrow window keeps one-line rows: no did line', () => {
    mockMatchMedia(() => false);
    renderWithIdx(<Sidebar />, { state: st() });
    expect(document.querySelectorAll('[data-chat-row] [data-preview]').length).toBe(0);
  });
});


