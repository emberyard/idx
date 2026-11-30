// IDX-1482 / IDX-1483 / IDX-1484 (found by live:display, IDX-1433): jsdom has no layout, so these pin the classes that give the measured result:
// a text link's hit area is 24 px+ without moving its line, a search box's typing area fills the box, a count badge is full ink.
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SearchField } from './SearchField';
import { Segmented } from './Segmented';
import { Tabs } from './Tabs';
import { TextLink } from './TextLink';

const classes = (e: Element) => (e.getAttribute('class') ?? '').split(/\s+/);

it('IDX-1482: a text link pads 4 px above and below and takes it back with a negative margin', () => {
  render(<TextLink>Show me</TextLink>);
  const c = classes(screen.getByRole('button', { name: 'Show me' }));
  expect(c).toContain('py-1');
  expect(c).toContain('-my-1');
  expect(c).not.toContain('p-0');
});

it('IDX-1483: the search input stretches to the field (no h-full against a min-height box)', () => {
  render(<SearchField value="" onValueChange={() => undefined} label="Search settings" />);
  const c = classes(screen.getByRole('searchbox', { name: 'Search settings' }));
  expect(c).toContain('self-stretch');
  expect(c).not.toContain('h-full');
});

it('IDX-1484: tab and segmented count badges are drawn in full ink, not the muted ink', () => {
  render(<>
    <Tabs label="Kinds" items={[{ value: 'a', label: 'Archived', badge: 40 }]} value="a" onValueChange={() => undefined} />
    <Segmented label="Pick" options={[{ value: 'b', label: 'Chats', badge: 7 }]} value="b" onValueChange={() => undefined} />
  </>);
  for (const b of [document.querySelector('[data-tab-badge]'), document.querySelector('[data-segment-badge]')]) {
    expect(b).not.toBeNull();
    expect(classes(b!)).toContain('text-foreground');
    expect(classes(b!)).not.toContain('text-muted-foreground');
  }
});
