import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Tabs } from './Tabs';

function H() {
  const [v, setV] = useState<'unified' | 'split'>('unified');
  return <Tabs variant="underline" label="Diff mode" value={v} onValueChange={setV} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />;
}
it('a close button per tab, and Delete or the platform close key moves focus to the neighbour', async () => {
  const closed: string[] = [];
  function C() {
    const [items, setItems] = useState([{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }, { value: 'c', label: 'Three' }]);
    const [v, setV] = useState('b');
    return <Tabs variant="underline" label="Open" value={v} onValueChange={setV} onClose={(id) => { closed.push(id); setItems((xs) => { const i = xs.findIndex((t) => t.value === id); const neighbour = xs[i + 1] ?? xs[i - 1]; if (neighbour) setV(neighbour.value); return xs.filter((t) => t.value !== id); }); }} items={items} />;
  }
  const user = userEvent.setup();
  render(<C />);
  expect(screen.getByRole('button', { name: 'Close Two' })).toBeInTheDocument();
  screen.getByRole('tab', { name: 'Two' }).focus();
  await user.keyboard('{Delete}');
  expect(closed).toEqual(['b']);
  expect(screen.getByRole('tab', { name: 'Three' })).toHaveFocus();
  await user.keyboard('{Meta>}w{/Meta}');
  expect(closed).toContain('c');
});
it('is a tablist with arrow-key selection', async () => {
  const user = userEvent.setup();
  render(<H />);
  expect(screen.getByRole('tablist', { name: 'Diff mode' })).toBeInTheDocument();
  const unified = screen.getByRole('tab', { name: 'Unified' });
  expect(unified).toHaveAttribute('aria-selected', 'true');
  unified.focus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveFocus();
  await user.keyboard('{Home}');
  expect(screen.getByRole('tab', { name: 'Unified' })).toHaveAttribute('aria-selected', 'true');
});

it('segmented picks a value, so it is the one Segmented control (radios), with a check only when asked for', () => {
  const items = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }];
  const { rerender } = render(<Tabs label="x" items={items} value="a" onValueChange={() => undefined} />);
  expect(screen.getByRole('radiogroup', { name: 'x' })).toHaveAttribute('data-kit', 'segmented');
  expect(screen.queryByRole('tab')).toBeNull();
  expect(document.querySelector('[data-segment-check]')).toBeNull();
  rerender(<Tabs label="x" items={items} value="a" onValueChange={() => undefined} checkPicked />);
  expect(screen.getByRole('radio', { name: 'Alpha' }).querySelector('[data-segment-check]')).not.toBeNull();
  expect(screen.getByRole('radio', { name: 'Beta' }).querySelector('[data-segment-check]')).toBeNull();
});

it('IDX-1515: a long tab label shrinks and truncates inside its own box, so it never runs under the close button', () => {
  render(<Tabs label="Runs" variant="underline" value="a" onValueChange={() => undefined} onClose={() => undefined}
    items={[{ value: 'a', label: 'IDX-1504 All chats page fixes and more words', title: 'IDX-1504 All chats page fixes and more words', className: 'max-w-details-tab' }]} />);
  const tab = screen.getByRole('tab');
  expect(tab.className.split(/\s+/)).not.toContain('shrink-0');
  expect(tab.className.split(/\s+/)).toContain('min-w-0');
  expect(tab.querySelector('span.truncate')).not.toBeNull();
  const close = screen.getByRole('button', { name: /Close IDX-1504/ });
  expect(close.className.split(/\s+/)).toContain('shrink-0');
});
