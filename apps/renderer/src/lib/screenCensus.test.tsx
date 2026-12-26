import { describe, expect, it } from 'vitest';
import { SettingsView } from '../settings/SettingsView';
import { ProjectsPage } from '../projects/ProjectsPage';
import { ActivityPage } from '../activity/ActivityPage';
import { InboxPage } from '../inbox/InboxPage';
import { CommitSheet } from '../ship/CommitSheet';
import { Transcript } from '../chat/Transcript';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

/**
 * IDX-1183 r3 lift 15. Headless census of the main screens in dark.
 * A count may sit above DIRECTION.md when today's UI still does; that number is the baseline and may only go down
 * (a lower count renames the test STALE so the baseline is tightened). A count above its baseline fails.
 */
const LIMIT = { hues: 2, sizes: 5, weights: 3, radii: 5, chipsPerRow: 1, filled: 1, animations: 1 } as const;
type Counts = Record<keyof typeof LIMIT, number>;

/** Per-screen ceiling. Equal to the direction limit where the screen already passes; otherwise today's measured count. */
const BASELINE: Record<string, Counts> = {
  'chat-long': { hues: 2, sizes: 5, weights: 4, radii: 5, chipsPerRow: 1, filled: 2, animations: 1 },
  inbox: { hues: 2, sizes: 5, weights: 3, radii: 5, chipsPerRow: 1, filled: 1, animations: 1 },
  'settings-general': { hues: 2, sizes: 6, /* ticket 1617: the fold toggles use the caption size (12), the one the sidebar section toggles already use */  weights: 3, radii: 5, chipsPerRow: 1, filled: 1, animations: 1 },
  activity: { hues: 2, sizes: 5, weights: 3, radii: 5, chipsPerRow: 1, filled: 1, animations: 1 },
  projects: { hues: 2, sizes: 5, weights: 3, radii: 5, chipsPerRow: 2, /* ticket 2030: the drawing fills Add project and the picked project's New chat */ filled: 2, animations: 1 },
  'commit-sheet': { hues: 2, sizes: 5, weights: 3, radii: 5, chipsPerRow: 1, filled: 1, animations: 1 },
};

const HUE = /\b(?:text|bg|border|fill|stroke)-(?:attn|danger|ok|error|warning)(?:-[\w]+)?\b/;
const SIZE = /\b(?:text-(?:xs|sm|base|lg|xl|2xl|3xl)|type-(?:caption|meta|ui|read|stat)|page-title|section-title|card-title|text-prose)\b/;
const WEIGHT = /\bfont-(?:normal|medium|semibold|bold)\b/;
const RADIUS = /\brounded-(?:sm|md|lg|xl|full|none)\b/;

function census(root: HTMLElement): Counts {
  const hues = new Set<string>();
  const sizes = new Set<string>();
  const weights = new Set<string>();
  const radii = new Set<string>();
  let chipsPerRow = 0;
  let filled = 0;
  let animations = 0;
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    const cls = el.className?.toString?.() ?? '';
    for (const m of cls.match(new RegExp(HUE, 'g')) ?? []) hues.add(m.replace(/^(text|bg|border|fill|stroke)-/, ''));
    // `text-sm` is the same token as `type-ui` (packages/tokens: sm -> ui): one size, counted once.
    for (const m of cls.match(new RegExp(SIZE, 'g')) ?? []) sizes.add(m === 'text-sm' ? 'type-ui' : m);
    for (const m of cls.match(new RegExp(WEIGHT, 'g')) ?? []) weights.add(m);
    for (const m of cls.match(new RegExp(RADIUS, 'g')) ?? []) radii.add(m);
    if (el.getAttribute('data-variant') === 'primary' && el.getAttribute('data-kit') === 'button') filled += 1;
    if (/\banimate-(?:pulse|spin|loader)/.test(cls)) animations += 1;
    const row = el.getAttribute('role') === 'row' ? el : null;
    if (row) {
      const chips = row.querySelectorAll('[data-kit=badge], [data-kit=chip], [data-chip]').length;
      chipsPerRow = Math.max(chipsPerRow, chips);
    }
  }
  return { hues: hues.size, sizes: sizes.size, weights: weights.size, radii: radii.size, chipsPerRow, filled, animations };
}

function check(name: string, root: HTMLElement) {
  const got = census(root);
  const cap = BASELINE[name]!;
  for (const key of Object.keys(LIMIT) as Array<keyof typeof LIMIT>) {
    expect(got[key], `${name} ${key} is ${got[key]} (baseline ${cap[key]}${got[key] < cap[key] ? '; STALE, lower the baseline' : ''})`).toBeLessThanOrEqual(cap[key]);
  }
}

const project = makeProject({ id: 'p1', name: 'Site', path: '/tmp/site' });
const session = makeSession({ id: 's1', projectId: 'p1', title: 'Notes' });

describe('screen census (IDX-1183 r3)', () => {
  it('settings general stays within its baseline', () => {
    const { container } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    check('settings-general', container);
  });
  it('projects stays within its baseline', () => {
    const { container } = renderWithIdx(<ProjectsPage />, { state: { view: 'projects', projects: { p1: project }, sessions: { s1: session } } });
    check('projects', container);
  });
  it('activity stays within its baseline', () => {
    const { container } = renderWithIdx(<ActivityPage />, { state: { view: 'activity', projects: { p1: project } } });
    check('activity', container);
  });
  it('inbox stays within its baseline', () => {
    const { container } = renderWithIdx(<InboxPage />, { state: { view: 'home', projects: { p1: project }, sessions: { s1: session } } });
    check('inbox', container);
  });
  it('a long answer stays within its baseline', () => {
    const text = '## Heading\n\nA **bold** word and a paragraph that is long enough to count.\n\n- one\n- two';
    const message = makeMessage({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text }] });
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: project }, sessions: { s1: session }, messages: { s1: [message] } },
    });
    check('chat-long', container);
  });
  it('the commit sheet stays within its baseline', () => {
    const { container } = renderWithIdx(<CommitSheet sessionId="s1" />, {
      state: { activeProjectId: 'p1', projects: { p1: project }, sessions: { s1: session } },
    });
    check('commit-sheet', container);
  });
});
