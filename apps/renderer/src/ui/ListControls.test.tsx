import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { capList, ListFilter, ShowAllButton, useCappedList } from './ListControls';
import { splitTabs, tabsThatFit } from './TabOverflow';

const items = Array.from({ length: 400 }, (_, i) => ({ id: `i${i}`, name: i % 2 ? `odd ${i}` : `even ${i}` }));
const text = (i: { name: string }) => i.name;

function Harness() {
  const list = useCappedList(items, { cap: 5, text });
  return (
    <div>
      {list.filterable ? <ListFilter label="Filter things" value={list.query} onChange={list.setQuery} /> : null}
      <ul aria-label="things">{list.shown.map((i) => <li key={i.id}>{i.name}</li>)}</ul>
      <ShowAllButton list={list} noun="things" />
    </div>
  );
}

describe('ticket 76 list controls', () => {
  it('capList caps, filters and keeps pinned rows', () => {
    expect(capList(items, { cap: 10, text }).shown).toHaveLength(10);
    expect(capList(items, { cap: 10, text }).hidden).toBe(390);
    expect(capList(items, { cap: 10, text, expanded: true }).shown).toHaveLength(400);
    const f = capList(items, { cap: 10, text, query: 'odd 39' });
    expect(f.matching).toBe(6); // 39, 391, 393, 395, 397, 399
    expect(capList(items, { cap: 3, text, keep: (i) => i.id === 'i300' }).shown.map((i) => i.id)).toEqual(['i0', 'i1', 'i2', 'i300']);
  });

  it('400 rows render as 5 + "Show all 400", and the filter narrows them', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    await user.type(screen.getByRole('searchbox', { name: 'Filter things' }), 'odd 39');
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Show all 6 things' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    await user.clear(screen.getByRole('searchbox', { name: 'Filter things' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(400);
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  it('splitTabs keeps the active tab visible and moves the rest into overflow', () => {
    const tabs = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}` }));
    const a = splitTabs(tabs, 't2', 8);
    expect(a.visible).toHaveLength(8);
    expect(a.overflow).toHaveLength(292);
    const b = splitTabs(tabs, 't250', 8);
    expect(b.visible.map((t) => t.id)).toContain('t250');
    expect(b.visible).toHaveLength(8);
    expect(b.overflow.map((t) => t.id)).toContain('t7');
    expect(b.overflow).toHaveLength(292);
    expect(splitTabs(tabs.slice(0, 3), 't1', 8)).toEqual({ visible: tabs.slice(0, 3), overflow: [] });
  });

  it('IDX-631: tabsThatFit counts by measured width: every tab keeps its least width, "N more" gets one slot, at least one shows', () => {
    // 96 px tabs with 8 px gaps: 4 fit in 410 px; with 10 tabs, one slot goes to "N more".
    expect(tabsThatFit(4, 410, 96, 8, 8)).toBe(4);
    expect(tabsThatFit(10, 410, 96, 8, 8)).toBe(3);
    expect(tabsThatFit(10, 5000, 96, 8, 8)).toBe(8);
    expect(tabsThatFit(10, 60, 96, 8, 8)).toBe(1);
    expect(tabsThatFit(3, 0, 96, 8, 8)).toBe(3);
  });
});
