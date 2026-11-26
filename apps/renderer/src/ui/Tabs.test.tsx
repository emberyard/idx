import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Tabs } from './Tabs';

function H() {
  const [v, setV] = useState<'unified' | 'split'>('unified');
  return <Tabs label="Diff mode" value={v} onValueChange={setV} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />;
}
it('a close button per tab, and Delete or the platform close key moves focus to the neighbour', async () => {
  const closed: string[] = [];
  function C() {
    const [items, setItems] = useState([{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }, { value: 'c', label: 'Three' }]);
    const [v, setV] = useState('b');
    return <Tabs label="Open" value={v} onValueChange={setV} onClose={(id) => { closed.push(id); setItems((xs) => { const i = xs.findIndex((t) => t.value === id); const neighbour = xs[i + 1] ?? xs[i - 1]; if (neighbour) setV(neighbour.value); return xs.filter((t) => t.value !== id); }); }} items={items} />;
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

const checkItems = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }];
it('a plain segmented control marks the picked tab with fill only, no check', () => {
  render(<Tabs label="x" items={checkItems} value="a" onValueChange={() => undefined} />);
  expect(document.querySelector('[data-tab-check]')).toBeNull();
});
it('checkPicked adds a check to the picked tab only', () => {
  render(<Tabs label="x" items={checkItems} value="a" onValueChange={() => undefined} checkPicked />);
  expect(screen.getByRole('tab', { name: 'Alpha' }).querySelector('[data-tab-check]')).not.toBeNull();
  expect(screen.getByRole('tab', { name: 'Beta' }).querySelector('[data-tab-check]')).toBeNull();
});
it('a danger tab that is not picked wears a shield, so the risk is not colour alone', () => {
  render(<Tabs label="Trust" value="ask" onValueChange={() => {}} items={[{ value: 'ask', label: 'Ask' }, { value: 'full', label: 'Bypass', danger: true }]} />);
  const bypass = screen.getByRole('tab', { name: 'Bypass' });
  expect(bypass.querySelector('[data-tab-danger]')).not.toBeNull();
  expect(bypass.querySelector('[data-tab-check]')).toBeNull();
  expect(bypass.className).toContain('text-danger-text');
});

it('segmented: the track takes the kit radius token (Tabs: md) and its segments sit one step inside it (sm), as Segmented does', async () => {
  const { KIT } = await import('@idx/tokens');
  render(<Tabs variant="segmented" label="Trust level" value="a" onValueChange={() => {}} items={[{ value: 'a', label: 'Ask' }, { value: 'b', label: 'Edits' }]} />);
  expect(KIT.Tabs.radius).toBe('md');
  expect(screen.getByRole('tablist').className).toMatch(new RegExp(`\\brounded-${KIT.Tabs.radius}\\b`));
  for (const t of screen.getAllByRole('tab')) expect(t.className).toMatch(/\brounded-sm\b/);
});
