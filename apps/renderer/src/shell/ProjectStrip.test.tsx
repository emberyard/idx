import { getPreloadMock as pm } from '../test/preloadMock';
import { createEvent, fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip } from './ProjectStrip';

const state = {
  windowProjectIds: ['p1', 'p2'],
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx' }), p2: makeProject({ id: 'p2', name: 'sandbox-7' }) },
  sessions: { s: makeSession({ id: 's', projectId: 'p2', status: 'working' as const }) },
};

it('renders project tabs with active state and a busy glyph', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(screen.getByRole('tablist', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('img', { name: 'Working' })).toBeInTheDocument();
});
it('switches project on click', async () => {
  const { user, client } = renderWithIdx(<ProjectStrip />, { state });
  await user.click(screen.getByRole('tab', { name: /sandbox-7/ }));
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});
it('dragging a tab hands the drag to main (start → end; main decides tear-off)', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  const dt = { setData() {}, getData: () => 'p2', types: ['application/x-idx-project'], effectAllowed: '', dropEffect: 'none' };
  fireEvent.dragStart(tab, { dataTransfer: dt });
  expect(pm().drag.start).toHaveBeenCalledWith('p2');
  fireEvent.dragEnd(tab, { dataTransfer: dt, screenX: -500, screenY: -500 });
  expect(pm().drag.end).toHaveBeenCalled();
});
it('drop on the strip reports the insertion index to main', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  fireEvent.dragOver(strip, { dataTransfer: dt, clientX: 5 });
  fireEvent.drop(strip, { dataTransfer: dt, clientX: 5 });
  // jsdom tabs have zero width, so the pointer lands after the last tab.
  expect(pm().drag.drop).toHaveBeenCalledWith(2);
});

const mixed = {
  windowProjectIds: ['s1', 'r1', 's2', 'r2', 'gone'],
  activeProjectId: 'r1',
  projects: {
    s1: makeProject({ id: 's1', name: 'chat-one' }),
    r1: makeProject({ id: 'r1', name: 'idx', kind: 'repo' as const }),
    s2: makeProject({ id: 's2', name: 'Fix login bug' }),
    r2: makeProject({ id: 'r2', name: 'site', kind: 'repo' as const }),
    gone: makeProject({ id: 'gone', name: 'old chat', archived: true }),
  },
};
it('lists real projects first, then a divider, then sandboxes with a chat icon; archived ones are hidden', () => {
  renderWithIdx(<ProjectStrip />, { state: mixed });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const order = [...strip.children].map((el) => (el.getAttribute('role') === 'separator' ? '|' : el.textContent));
  expect(order).toEqual(['idx', 'site', '|', 'chat-one', 'Fix login bug']);
  expect(screen.queryByRole('tab', { name: /old chat/ })).toBeNull();
  const kinds = screen.getAllByRole('tab').map((t) => t.querySelector('svg')?.getAttribute('data-kind'));
  expect(kinds).toEqual(['repo', 'repo', 'sandbox', 'sandbox']);
});
it('no divider when the window holds only one kind', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(screen.queryByRole('separator')).toBeNull();
});
it('a drop maps the visual slot back to the window list index', () => {
  renderWithIdx(<ProjectStrip />, { state: mixed });
  const tabs = screen.getAllByRole('tab');
  // Visual order idx, site, chat-one, Fix login bug; give each a 100-wide rect.
  tabs.forEach((t, i) => { t.getBoundingClientRect = () => ({ left: i * 100, width: 100 }) as DOMRect; });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  // jsdom's DragEvent drops clientX from the init dict, so set it on the event itself.
  const dropAt = (x: number) => {
    const ev = createEvent.drop(strip, { dataTransfer: dt });
    Object.defineProperty(ev, 'clientX', { value: x });
    fireEvent(strip, ev);
  };
  dropAt(210); // before chat-one (window index 0)
  expect(pm().drag.drop).toHaveBeenLastCalledWith(0);
  dropAt(120); // before site (window index 3)
  expect(pm().drag.drop).toHaveBeenLastCalledWith(3);
  dropAt(999); // after the last tab
  expect(pm().drag.drop).toHaveBeenLastCalledWith(5);
});

it('overflow: tabs ellipsize (no shrink-0), the strip scrolls with a hidden scrollbar, fades the hidden side, wheel scrolls sideways, active tab scrolled into view', () => {
  const seen: Element[] = [];
  const orig = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) { seen.push(this); };
  try {
    renderWithIdx(<ProjectStrip />, { state });
    const strip = screen.getByRole('tablist', { name: 'Projects' });
    expect(strip).toHaveClass('overflow-x-auto', 'scrollbar-none', 'edge-fade');
    const tab = screen.getByRole('tab', { name: /idx/ });
    expect(tab).not.toHaveClass('shrink-0');
    expect(tab).toHaveClass('min-w-(--tab-min)');
    expect(seen).toContain(tab);
    // Fake an overflowing strip scrolled to the middle.
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 600 });
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 200 });
    fireEvent.wheel(strip, { deltaY: 120, deltaX: 0 });
    expect(strip.scrollLeft).toBe(120);
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute('data-fade', 'both');
    strip.scrollLeft = 0;
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute('data-fade', 'end');
  } finally {
    Element.prototype.scrollIntoView = orig;
  }
});
