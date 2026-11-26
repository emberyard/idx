import { useRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Check } from 'lucide-react';
import { MENUS } from '#config';
import { DropdownMenu, type MenuEntry, typeaheadMatch } from './DropdownMenu';

it('the model menu grows with its line, from 200 px up to 320, and keeps radius xl', () => {
  const long = 'gemini-2.5-pro-preview-06-05-thinking-exp-01-21';
  render(<DropdownMenu label="Model" shape="model" open entries={[{ kind: 'item', id: 'm', label: 'Gemini 2.5 Pro Preview', description: long, onSelect: () => {} }]} trigger={(p) => <Button {...p}>Model</Button>} />);
  const menu = screen.getByRole('menu', { name: 'Model' });
  expect(menu.className).toMatch(/\bw-max\b/);
  expect(menu.className).toMatch(/\bmin-w-model-menu\b/);
  expect(menu.className).toMatch(/\bmax-w-model-menu-max\b/);
  expect(menu.style.maxWidth).toContain('--idx-size-model-menu-max');
  expect(menu.className).toMatch(/\boverflow-x-hidden\b/);
  expect(menu.className).not.toMatch(/(?:^|\s)w-model-menu(?:\s|$)/);
  expect(menu.className).toMatch(/\brounded-xl\b/);
  const label = menu.querySelector('[data-menu-label]') as HTMLElement;
  expect(label.className).toMatch(/\bmin-w-0\b/);
  expect(label.className).toMatch(/\bmax-w-full\b/);
  expect(label.className).not.toMatch(/\bw-max\b/);
  expect(label.className).not.toMatch(/\bflex-1\b/);
  const hint = screen.getByText(long);
  expect(hint.className).toMatch(/\btruncate\b/);
  expect(hint.className).not.toMatch(/\bwhitespace-nowrap\b/);
});

it('ArrowRight reaches a row pin button, which has the focus ring and does not run the row', async () => {
  const user = userEvent.setup();
  const onPin = vi.fn();
  const onSelect = vi.fn();
  render(<DropdownMenu label="Models" entries={[{ kind: 'item', id: 'm', label: 'Opus', onSelect, onPin }]} trigger={(p) => <Button {...p}>More</Button>} />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.keyboard('{ArrowRight}');
  const pin = screen.getByRole('button', { name: /pin/i });
  expect(pin).toHaveFocus();
  expect(pin.className).toMatch(/\bfocus-ring\b/);
  await user.keyboard('{Enter}');
  expect(onPin).toHaveBeenCalledOnce();
  expect(onSelect).not.toHaveBeenCalled();
});

it('Tab from an open menu moves to the next control after the button that opened it', async () => {
  const user = userEvent.setup();
  render(
    <>
      <DropdownMenu label="Session actions" entries={[{ kind: 'item', id: 'pin', label: 'Pin', onSelect: () => {} }]} trigger={(p) => <Button {...p}>More</Button>} />
      <Button>After</Button>
    </>,
  );
  await user.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.keyboard('{Tab}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
});

it('opens a keyboard-navigable menu and selects an item', async () => {
  const user = userEvent.setup();
  const pin = vi.fn();
  const archive = vi.fn();
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'l', label: 'Session' },
    { kind: 'item', id: 'pin', label: 'Pin', onSelect: pin },
    { kind: 'separator', id: 's' },
    { kind: 'item', id: 'archive', label: 'Archive', destructive: true, onSelect: archive },
  ];
  render(<DropdownMenu label="Session actions" entries={entries} trigger={(p) => <Button {...p}>More</Button>} />);
  const trigger = screen.getByRole('button', { name: 'More' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await user.click(trigger);
  expect(screen.getByRole('menu', { name: 'Session actions' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(archive).toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();
});

// ticket 373: focus left outside the menu (terminal right-click menu): Esc still closes it.
it('Esc closes a menu while focus is outside it', async () => {
  const user = userEvent.setup();
  const closed = vi.fn();
  function Wrap() {
    const ref = useRef<HTMLSpanElement>(null);
    return <><textarea aria-label="term" /><span ref={ref} /><DropdownMenu label="Ctx" entries={[{ kind: 'item', id: 'a', label: 'A', onSelect: vi.fn() }]} anchorRef={ref} open onOpenChange={closed} /></>;
  }
  render(<Wrap />);
  screen.getByLabelText('term').focus();
  await user.keyboard('{Escape}');
  expect(closed).toHaveBeenCalledWith(false);
});

// ticket 76: paging, type-ahead, labels skipped, active row scrolled into view, checked row active on open.
const many = (n: number, onSelect = vi.fn()): MenuEntry[] => [
  { kind: 'label', id: 'head', label: 'Section' },
  ...Array.from({ length: n }, (_, i): MenuEntry => ({ kind: 'item', id: `i${i}`, label: `Item ${i}`, onSelect })),
];
const activeLabel = () => document.querySelector('[data-active]')?.textContent;

it('PageDown/PageUp move by a page (clamped), Home/End jump, labels are never active', async () => {
  const user = userEvent.setup();
  const count = MENUS.pageStep * 2 + 3;
  render(<DropdownMenu label="Long" entries={many(count)} trigger={(p) => <Button {...p}>Open</Button>} />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(activeLabel()).toBe('Item 0');
  await user.keyboard('{PageDown}');
  expect(activeLabel()).toBe(`Item ${MENUS.pageStep}`);
  await user.keyboard('{PageDown}{PageDown}{PageDown}');
  expect(activeLabel()).toBe(`Item ${count - 1}`);
  await user.keyboard('{PageUp}');
  expect(activeLabel()).toBe(`Item ${count - 1 - MENUS.pageStep}`);
  await user.keyboard('{Home}');
  expect(activeLabel()).toBe('Item 0');
  await user.keyboard('{ArrowUp}');
  expect(activeLabel()).toBe(`Item ${count - 1}`);
  await user.keyboard('{End}{ArrowDown}');
  expect(activeLabel()).toBe('Item 0');
});

it('scrolls the active item into view and caps the menu height', async () => {
  const user = userEvent.setup();
  const spy = vi.fn();
  const proto = HTMLElement.prototype as unknown as { scrollIntoView?: (o?: unknown) => void };
  const prev = proto.scrollIntoView;
  proto.scrollIntoView = spy;
  try {
    render(<DropdownMenu label="Long" entries={many(MENUS.pageStep * 2)} trigger={(p) => <Button {...p}>Open</Button>} />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    spy.mockClear();
    await user.keyboard('{End}');
    expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    const menu = screen.getByRole('menu', { name: 'Long' });
    expect(menu.className).toContain('overflow-y-auto');
    expect(menu.style.maxHeight).not.toBe('');
  } finally {
    if (prev) proto.scrollIntoView = prev; else delete proto.scrollIntoView;
  }
});

it('type-ahead jumps to the first item starting with the letters typed, and opens on the checked item', async () => {
  const user = userEvent.setup();
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'l', label: 'Zone' },
    { kind: 'item', id: 'a', label: 'Alpha', onSelect: vi.fn() },
    { kind: 'item', id: 'b', label: 'Bravo', checked: true, onSelect: vi.fn() },
    { kind: 'item', id: 'c', label: 'Beta', onSelect: vi.fn() },
    { kind: 'item', id: 'z', label: 'Zulu', onSelect: vi.fn() },
  ];
  render(<DropdownMenu label="Letters" entries={entries} trigger={(p) => <Button {...p}>Open</Button>} />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(activeLabel()).toBe('Bravo');
  await user.keyboard('z');
  expect(activeLabel()).toBe('Zulu');
});

it('typeaheadMatch: prefixes, cycling a repeated letter, reset after the window', () => {
  const labels = ['Alpha', 'Bravo', 'Beta', 'Zulu'];
  const st = { text: '', at: 0 };
  const t0 = MENUS.typeaheadResetMs * 10;
  expect(typeaheadMatch(labels, 0, st, 'b', t0)).toBe(1);
  expect(typeaheadMatch(labels, 1, st, 'e', t0 + 1)).toBe(2);
  const cyc = { text: '', at: 0 };
  expect(typeaheadMatch(labels, 0, cyc, 'b', t0)).toBe(1);
  expect(typeaheadMatch(labels, 1, cyc, 'b', t0 + 1)).toBe(2);
  expect(typeaheadMatch(labels, 2, cyc, 'b', t0 + 2)).toBe(1);
  expect(typeaheadMatch(labels, 1, cyc, 'z', t0 + MENUS.typeaheadResetMs * 2)).toBe(3);
  expect(typeaheadMatch(labels, 3, { text: '', at: 0 }, 'q', t0)).toBeNull();
});

it('ticket 161: a menu opened from its trigger hangs under that trigger, not under a wider anchorRef container', async () => {
  const user = userEvent.setup();
  const rect = (l: number, w: number) => ({ left: l, right: l + w, top: 50, bottom: 74, width: w, height: 24, x: l, y: 50, toJSON: () => ({}) }) as DOMRect;
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'wide') return rect(0, 600);
    if (this.getAttribute('aria-label') === 'More') return rect(900, 24);
    return rect(0, 0);
  });
  function Host() {
    const wide = useRef<HTMLDivElement>(null);
    return (
      <div>
        <div ref={wide} data-testid="wide" />
        <DropdownMenu label="Chat" align="end" anchorRef={wide} entries={[{ kind: 'item', id: 'a', label: 'Alpha', onSelect: vi.fn() }]}
          trigger={(p) => <Button {...p} aria-label="More">⋯</Button>} />
      </div>
    );
  }
  render(<Host />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  const menu = screen.getByRole('menu');
  expect(parseFloat(menu.style.left)).toBeGreaterThanOrEqual(900);
  spy.mockRestore();
});

// ticket 204: a row with a submenu opens its entries in place (Back row first); the menu stays open until a target is chosen.
it('a submenu row opens its targets in place; ← and Back return; choosing a target closes the menu', async () => {
  const user = userEvent.setup();
  const reveal = vi.fn();
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'copy', label: 'Copy path', onSelect: vi.fn() },
    { kind: 'item', id: 'open-in', label: 'Open in', onSelect: () => undefined, submenu: [
      { kind: 'item', id: 'cursor', label: 'Cursor', onSelect: vi.fn() },
      { kind: 'item', id: 'finder', label: 'Finder', onSelect: reveal },
    ] },
  ];
  render(<DropdownMenu label="File" entries={entries} trigger={(p) => <Button {...p}>More</Button>} />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  const labels = () => screen.getAllByRole('menuitem').map((m) => m.textContent);
  expect(labels()).toEqual(['Copy path', 'Open in']);
  await user.click(screen.getByRole('menuitem', { name: 'Open in' }));
  expect(screen.getByRole('menu', { name: 'File' })).toBeInTheDocument();
  expect(labels()).toEqual(['Open in', 'Cursor', 'Finder']); // Back row, then the targets
  expect(activeLabel()).toBe('Cursor'); // the first target is active, not Back
  await user.keyboard('{ArrowLeft}');
  expect(labels()).toEqual(['Copy path', 'Open in']);
  await user.keyboard('{ArrowDown}{ArrowRight}{ArrowDown}{Enter}');
  expect(reveal).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'More' }));
  expect(labels()).toEqual(['Copy path', 'Open in']); // reopened at the top level
});

// IDX-587: screen-reader model, danger rows, dimmed rows.
const open = async (entries: MenuEntry[]) => {
  const user = userEvent.setup();
  render(<DropdownMenu label="M" entries={entries} trigger={(p) => <Button {...p}>Open</Button>} />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  return user;
};
const noop = vi.fn();

it('keeps focus on the menu and aria-activedescendant follows the arrow keys', async () => {
  const user = await open([
    { kind: 'item', id: 'a', label: 'Alpha', onSelect: noop },
    { kind: 'item', id: 'b', label: 'Beta', onSelect: noop },
    { kind: 'item', id: 'c', label: 'Gamma', onSelect: noop },
  ]);
  const menu = screen.getByRole('menu');
  const current = () => document.getElementById(menu.getAttribute('aria-activedescendant') ?? '')?.textContent;
  expect(menu).toHaveFocus();
  expect(current()).toBe('Alpha');
  await user.keyboard('{ArrowDown}');
  expect(menu).toHaveFocus();
  expect(current()).toBe('Beta');
  await user.keyboard('{End}');
  expect(current()).toBe('Gamma');
  await user.keyboard('{Home}');
  expect(current()).toBe('Alpha');
  await user.keyboard('g');
  expect(current()).toBe('Gamma');
  const ids = screen.getAllByRole('menuitem').map((i) => i.id);
  expect(new Set(ids).size).toBe(3);
  expect(ids.every((i) => i !== '')).toBe(true);
});

it('points aria-describedby at the item description', async () => {
  await open([{ kind: 'item', id: 'a', label: 'Alpha', description: 'Why it matters', onSelect: noop }, { kind: 'item', id: 'b', label: 'Beta', onSelect: noop }]);
  const [a, b] = screen.getAllByRole('menuitem');
  expect(document.getElementById(a!.getAttribute('aria-describedby')!)).toHaveTextContent('Why it matters');
  expect(b).not.toHaveAttribute('aria-describedby');
});

it('a danger row has a separator above it, a shield in the danger colour and keeps its hint', async () => {
  await open([
    { kind: 'item', id: 'a', label: 'Plain', icon: Check, onSelect: noop },
    { kind: 'item', id: 'd1', label: 'Danger', icon: Check, destructive: true, description: 'Cannot be undone', onSelect: noop },
    { kind: 'item', id: 'd2', label: 'Danger two', destructive: true, onSelect: noop },
  ]);
  const items = screen.getAllByRole('menuitem');
  expect(items[1]!.previousElementSibling).toHaveAttribute('role', 'separator');
  expect(items[2]!.previousElementSibling).toBe(items[1]); // grouped danger rows share one separator
  expect(screen.getAllByRole('separator')).toHaveLength(1);
  expect(items[1]!.className).toContain('[&_svg]:text-danger-text');
  expect(items[1]!.querySelector('svg')).toHaveClass('lucide-shield-alert');
  expect(items[0]!.querySelector('svg')).not.toHaveClass('lucide-shield-alert');
  expect(items[1]).toHaveTextContent('Cannot be undone');
});

it('ticket 1355: in a menu with no icons a danger row keeps its red label and draws no shield (no row has an icon then)', async () => {
  await open([
    { kind: 'item', id: 'a', label: 'Rename…', onSelect: noop },
    { kind: 'item', id: 'b', label: 'Reveal in Finder', onSelect: noop },
    { kind: 'item', id: 'd', label: 'Remove from list', destructive: true, onSelect: noop },
  ]);
  const items = screen.getAllByRole('menuitem');
  expect(items.every((r) => r.querySelector('svg') === null)).toBe(true);
  expect(items[2]!.className).toContain('text-danger-text');
});

it('a danger row first in the menu or after a separator gets no extra separator', async () => {
  await open([
    { kind: 'item', id: 'd', label: 'Danger', destructive: true, onSelect: noop },
    { kind: 'separator', id: 's' },
    { kind: 'item', id: 'e', label: 'Other', destructive: true, onSelect: noop },
  ]);
  expect(screen.getAllByRole('separator')).toHaveLength(1);
});

it('a dimmed row dims the label and icon, not the reason', async () => {
  await open([{ kind: 'item', id: 'a', label: 'Alpha', icon: Check, disabled: true, description: 'Nothing to do yet', onSelect: noop }, { kind: 'item', id: 'b', label: 'Beta', onSelect: noop }]);
  const row = screen.getAllByRole('menuitem')[0]!;
  expect(row).toHaveAttribute('aria-disabled', 'true');
  expect(row.className).not.toContain('opacity');
  expect(screen.getByText('Alpha').className).toContain('opacity');
  expect(row.querySelector('svg')!.getAttribute('class')).toContain('opacity');
  const reason = screen.getByText('Nothing to do yet');
  expect(reason.closest('[class*="opacity"]')).toBeNull();
  expect(reason.className).toContain('text-muted-foreground');
});

// ticket 639: Project settings ▸ Colour ▸: a submenu inside a submenu; Back and ← go up one level, not to the top.
it('a nested submenu goes back one level at a time; the row name is its label, the explanation its description', async () => {
  const user = userEvent.setup();
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'top', label: 'Rename', tooltip: 'Edits the name in place', onSelect: vi.fn() },
    { kind: 'item', id: 'settings', label: 'Project settings', onSelect: () => undefined, submenu: [
      { kind: 'item', id: 'colour', label: 'Colour', onSelect: () => undefined, submenu: [{ kind: 'item', id: 'red', label: 'Red', onSelect: vi.fn() }] },
    ] },
  ];
  render(<DropdownMenu label="Project" entries={entries} trigger={(p) => <Button {...p}>More</Button>} />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getByRole('menuitem', { name: 'Rename', description: 'Edits the name in place' })).toBeInTheDocument();
  await user.click(screen.getByRole('menuitem', { name: 'Project settings' }));
  await user.click(screen.getByRole('menuitem', { name: 'Colour' }));
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Colour', 'Red']);
  await user.keyboard('{ArrowLeft}');
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Project settings', 'Colour']);
  await user.click(screen.getByRole('menuitem', { name: 'Project settings' }));
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['RenameEdits the name in place', 'Project settings']);
});

it('a search box keeps spaces and Home, and a disabled pinned row does not run', async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const pinned = vi.fn();
  render(
    <DropdownMenu
      label="Models"
      search={{ label: 'Search models', placeholder: 'Search', empty: 'None' }}
      entries={[
        { kind: 'item', id: 'a', label: 'Alpha', onSelect },
        { kind: 'item', id: 'b', label: 'Beta', onSelect },
        { kind: 'item', id: 'p', label: 'Pinned', pin: 'end', disabled: true, onSelect: pinned },
      ]}
      trigger={(p) => <Button {...p}>Models</Button>}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Models' }));
  const box = screen.getByRole('searchbox', { name: 'Search models' }) as HTMLInputElement;
  expect(box).toHaveFocus();
  await user.keyboard('a ');
  expect(box.value).toBe('a ');
  expect(onSelect).not.toHaveBeenCalled();
  box.setSelectionRange(box.value.length, box.value.length);
  await user.keyboard('{Home}');
  expect(box.selectionStart).toBe(0);
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.click(screen.getByRole('menuitem', { name: 'Pinned' }));
  expect(pinned).not.toHaveBeenCalled();
});

it('Escape gives focus back to the trigger without popping its tooltip (over the Browser page a tip froze the page as a still)', async () => {
  const { Tooltip } = await import('./Tooltip');
  const user = userEvent.setup();
  render(<DropdownMenu label="More browser actions" entries={[{ kind: 'item', id: 'a', label: 'Zoom in', onSelect: vi.fn() }]}
    trigger={(p) => <Tooltip label="More browser actions"><Button {...p}>More</Button></Tooltip>} />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'More' })).toHaveFocus();
  await new Promise((r) => setTimeout(r, 700));
  expect(screen.queryByRole('tooltip')).toBeNull();
});
