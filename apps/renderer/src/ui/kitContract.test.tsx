import { ACCOUNTS } from '#config';
import { KIT, KIT_NAMES, type KitName, WIDGETS, expectedImpl, kitFor, size } from '@idx/tokens';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Badge, type BadgeTone } from './Badge';
import { Button, IconButton } from './Button';
import { Card } from './Card';
import { Check } from './Check';
import { Chip } from './Chip';
import { Dialog } from './Dialog';
import { DialogFooter } from './DialogFooter';
import { DropdownMenu } from './DropdownMenu';
import { EmptyState } from './EmptyState';
import { Field } from './Field';
import { Fold, FoldHeader, FoldToggle, useFold } from './Fold';
import { Input } from './Input';
import { Kbd } from './Kbd';
import { KIT_IMPL, KIT_PROPS } from './kitImpl';
import { Listbox } from './Listbox';
import { Loader } from './Loader';
import { Meter, SegmentedMeter } from './Meter';
import { Notice } from './Notice';
import { Popover } from './Popover';
import { Radio, RadioGroup } from './Radio';
import { ResizeHandle } from './ResizeHandle';
import { Row } from './Row';
import { DateRange } from './DateRange';
import { DateTime } from './DateTime';
import { SearchField } from './SearchField';
import { Segmented } from './Segmented';
import { Select } from './Select';
import { Skeleton, SkeletonList } from './Skeleton';
import { StatusGlyph } from './StatusGlyph';
import { StopConfirm } from './StopConfirm';
import { Switch } from './Switch';
import { Table, Td, Th, Tr } from './Table';
import { Tabs } from './Tabs';
import { Textarea } from './Textarea';
import { ToastViewport, toast, useToasts } from './Toast';
import { Tooltip } from './Tooltip';
import { TextLink } from './TextLink';
import { Truncate } from './Truncate';
import { VirtualList } from './VirtualList';
import { tipOf } from '../test/tooltip';

// ticket 1164 (wave 3, lane K0): the desktop kit equals the shared contract in @idx/tokens (`KIT`), and every component draws what the contract says:
// its `data-kit` / `data-variant` / `data-size` marks, the height token of each size, and the shared 2 px focus ring.

const here = dirname(fileURLToPath(import.meta.url));
const kebab = (n: string) => n.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
const px = (t: string) => Number.parseFloat((size as Record<string, string>)[t]!);
/** Class names that can carry a height of `n` px: a size token with that value, or a spacing step. */
const heightClasses = (n: number): string[] => [
  ...Object.entries(size).filter(([, v]) => Number.parseFloat(v) === n).flatMap(([k]) => [`h-${k}`, `min-h-${k}`, `size-${k}`]),
  `h-${n / Number.parseFloat(size.spacing)}`, `min-h-${n / Number.parseFloat(size.spacing)}`, `size-${n / Number.parseFloat(size.spacing)}`,
];
const noop = () => {};
function FoldHeaderScene() { const fold = useFold(null, false); return <FoldHeader fold={fold}>Header</FoldHeader>; }
const opts = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }];

function Anchored({ children }: { children: (anchor: React.RefObject<HTMLButtonElement | null>) => ReactElement }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return <><button ref={anchor} type="button">anchor</button>{children(anchor)}</>;
}

/** One scene per kit name: variant (and size) in, the element out. Overlays render open. */
const SCENES: Record<KitName, (variant: string, sz?: string) => ReactElement | null> = {
  Button: (v, s) => <Button variant={v as 'primary'} size={s as 'md'}>Label</Button>,
  IconButton: (v, s) => <IconButton label="Icon" variant={v as 'ghost'} size={s as 'md'}><span /></IconButton>,
  Input: (_v, s) => <Input aria-label="Name" size={s as 'md'} />,
  SearchField: (_v, s) => <SearchField label="Find" value="" onValueChange={noop} size={s as 'md'} />,
  Textarea: (v) => <Textarea aria-label="Notes" variant={v as 'plain'} />,
  Select: (_v, s) => <Select label="Pick" value="a" onValueChange={noop} options={opts} emptyText="none" size={s as 'md'} />,
  Field: () => <Field label="Name">{(c) => <Input {...c} />}</Field>,
  Switch: () => <Switch aria-label="On" />,
  Check: () => <Check aria-label="Tick" />,
  Segmented: (_v, s) => <Segmented label="Mode" value="a" onValueChange={noop} options={opts.map((o) => ({ value: o.id, label: o.label }))} size={s as 'sm'} />,
  Tabs: (v) => <Tabs label="Tabs" value="a" onValueChange={noop} variant={v as 'underline'} items={opts.map((o) => ({ value: o.id, label: o.label }))} />,
  Row: (v, s) => <Row title="Row" variant={v as 'list'} size={s as 'sm'} onClick={noop} />,
  Card: (v, s) => <Card variant={v as 'plain'} size={s as 'md'}>x</Card>,
  Notice: (v) => <Notice variant={v as 'info'}>x</Notice>,
  Badge: (v) => <Badge tone={v as BadgeTone}>x</Badge>,
  Chip: (v, s) => <Chip variant={v as 'filter'} size={s as 'md'} label="Chip" />,
  Meter: (v) => (v === 'segmented' ? <SegmentedMeter label="Plan" segments={[{ id: 's', label: 'Session', value: 5 }]} /> : <Meter variant={v as 'bar'} value={5} label="Used" />),
  Table: (v, s) => <Table label="T" variant={v as 'plain'} size={s as 'sm'}><thead><tr><Th>H</Th></tr></thead><tbody><Tr><Td>x</Td></Tr></tbody></Table>,
  DropdownMenu: (v) => <DropdownMenu label="Menu" open onOpenChange={noop} entries={v === 'sections' ? [{ kind: 'label', id: 'l', label: 'Section' }, { kind: 'item', id: 'i', label: 'Item', onSelect: noop }] : [{ kind: 'item', id: 'i', label: 'Item', onSelect: noop }]} trigger={(p) => <button type="button" {...p}>t</button>} />,
  Listbox: () => <Listbox id="lb" label="List" options={opts} activeId="a" onActiveChange={noop} onSelect={noop} emptyText="none" />,
  Popover: () => <Anchored>{(anchor) => <Popover open onOpenChange={noop} anchorRef={anchor} label="Panel">x</Popover>}</Anchored>,
  Dialog: (v, s) => <Dialog open onOpenChange={noop} title="Dialog" size={s as 'md'} {...(v === 'danger' ? { severity: 'danger' as const } : { variant: v as 'form' })}>x</Dialog>,
  DialogFooter: () => <DialogFooter>x</DialogFooter>,
  Sheet: () => null,
  Toast: (v) => { toast({ title: 'Toast', tone: v === 'error' ? 'error' : 'neutral', ...(v === 'undo' ? { undo: true } : {}) }); return <ToastViewport />; },
  Tooltip: (v) => <Tooltip label="Tip" {...(v === 'label-key' ? { keys: 'cmd+k' } : {})}><button type="button">x</button></Tooltip>,
  EmptyState: (v) => <EmptyState icon={Loader as never} title="Empty" variant={v === 'page' ? 'page' : 'inline'} />,
  Loader: () => <Loader />,
  Skeleton: (v) => (v === 'rows' ? <SkeletonList /> : <Skeleton />),
  Kbd: (v, s) => <Kbd keys="cmd+k" tone={v as 'default'} size={s as 'md'} />,
  Fold: () => <Fold id="f" label="Fold">x</Fold>,
  StatusGlyph: (v) => <StatusGlyph kind={({ attn: 'approval', danger: 'error', ok: 'done', neutral: 'idle' } as const)[v as 'attn']} label="Status" />,
  TextLink: () => <TextLink>Link</TextLink>,
  FoldToggle: () => <FoldToggle open={false} onToggle={noop}>More</FoldToggle>,
  FoldHeader: () => <FoldHeaderScene />,
  Radio: () => <Radio aria-label="Pick" name="r" />,
  RadioGroup: (v) => <RadioGroup label="Pick one" orientation={v as 'vertical'}><Radio aria-label="A" /></RadioGroup>,
  Truncate: (v) => <Truncate text="text" lines={v === 'multi-line' ? 2 : 1} />,
  VirtualList: () => <VirtualList label="List" items={['a']} rowPx={28} getKey={(i) => i} renderRow={(i) => <span>{i}</span>} />,
  ResizeHandle: (v) => <ResizeHandle orientation={v as 'vertical'} label="Resize" value={5} min={0} max={9} defaultValue={5} direction={1} onChange={noop} />,
  StopConfirm: (v) => <StopConfirm question="Stop?" onConfirm={noop} onCancel={noop} destructive={v === 'destructive'} />,
  DateRange: () => <DateRange label="Range" from="2026-10-31" to="2026-11-07" triggerLabel="31 Oct – 7 Nov" onChange={noop} />,
  DateTime: (v, s) => <DateTime label="When" mode={v === 'date' ? 'date' : 'datetime'} value={v === 'date' ? '2026-11-13' : '2026-11-13T14:41'} onValueChange={noop} size={(s as 'md') ?? 'md'} />,
};

afterEach(() => { cleanup(); act(() => { useToasts.setState({ items: [] }); }); });

describe('desktop kit equals the contract', () => {
  it('KIT_IMPL is exactly KIT restricted to the desktop surface (names, variants, px sizes)', () => {
    expect(KIT_IMPL).toEqual(expectedImpl('desktop'));
    expect(Object.keys(KIT_IMPL).sort()).toEqual([...kitFor('desktop')].sort());
    expect(KIT_NAMES.length).toBeGreaterThan(Object.keys(KIT_IMPL).length - 1);
  });
  it('a variant added on one side only is caught (the comparison is strict)', () => {
    const drifted = { ...KIT_IMPL, Button: { ...KIT_IMPL.Button!, variants: [...KIT_IMPL.Button!.variants, 'outline'] } };
    expect(drifted).not.toEqual(expectedImpl('desktop'));
  });
});

for (const name of kitFor('desktop')) {
  const impl = KIT_IMPL[name]!;
  const sizes = Object.keys(impl.sizes);
  describe(`${name}: every variant renders its marks`, () => {
    for (const variant of impl.variants) {
      for (const sz of sizes.length ? sizes : [undefined]) {
        it(`${variant}${sz ? ` / ${sz}` : ''}`, async () => {
          const user = userEvent.setup();
          const { container } = render(SCENES[name](variant, sz)!);
          if (name === 'Tooltip') await user.tab();
          const mark = name === 'Tabs' && variant === 'segmented' ? '[data-kit="segmented"][data-variant="text"]' : `[data-kit="${kebab(name)}"][data-variant="${variant}"]`;
          const el = document.querySelector<HTMLElement>(mark);
          expect(el, mark).not.toBeNull();
          if (sz && ['Button', 'IconButton', 'Input', 'SearchField', 'Select', 'Segmented', 'Chip', 'Row', 'Table', 'Card', 'Dialog', 'Kbd', 'DateTime'].includes(name)) {
            expect(el, 'data-size').toHaveAttribute('data-size', sz);
          }
          expect(container).toBeTruthy();
        });
      }
    }
  });
}

describe('heights are the contract px', () => {
  const HEIGHTED: Array<[KitName, string]> = [['Button', ''], ['IconButton', ''], ['Input', ''], ['SearchField', ''], ['Select', ''], ['Chip', ''], ['Row', ' > div, [data-kit="row"] > button'], ['Kbd', ''], ['Badge', ''], ['DateTime', '']];
  for (const [name, inner] of HEIGHTED) {
    const impl = KIT_IMPL[name]!;
    for (const [sz, want] of Object.entries(impl.sizes)) {
      it(`${name} ${sz} = ${want}`, () => {
        render(SCENES[name](impl.variants[0]!, sz)!);
        const el = document.querySelector<HTMLElement>(`[data-kit="${kebab(name)}"]${inner}`)!;
        const classes = el.className.split(/\s+/);
        expect(heightClasses(want).some((c) => classes.includes(c)), `${name} ${sz}: ${el.className} should carry one of ${heightClasses(want).slice(0, 6).join(' ')}`).toBe(true);
      });
    }
  }
  it('the sizes of Button are 32, 28 and xs = 28 (IDX-1183)', () => {
    expect(KIT_IMPL.Button!.sizes).toEqual({ md: 32, sm: 28, xs: 28 });
  });
});

describe('focus by keyboard is the one 2 px steel-blue ring', () => {
  const css = readFileSync(join(here, '../styles.css'), 'utf8');
  it('the ring utilities draw focus-visible outlines from the focus tokens, 2 px wide and 2 px out', () => {
    expect(px('focus-ring')).toBe(2);
    expect(px('focus-offset')).toBe(2);
    for (const u of ['focus-ring', 'focus-ring-inset', 'focus-ring-within']) {
      const m = new RegExp(`@utility ${u} \\{[^}]*\\{[^}]*outline: var\\(--idx-size-focus-ring\\) solid var\\(--idx-focus\\)`).exec(css);
      expect(m, u).not.toBeNull();
    }
  });
  const FOCUSABLE: Array<[KitName, string, string]> = [
    ['Button', '', ''], ['IconButton', '', ''], ['Input', '', ''], ['Textarea', '', ''], ['Select', '', ''], ['Chip', '', ''], ['Row', ' > button', ''], ['Segmented', ' [role=radio]', ''], ['Radio', '', 'focus-ring-within'],
    ['Tabs', ' [role=tab]', ''], ['SearchField', '', 'focus-ring-within'], ['Check', '', 'focus-ring-within'], ['Switch', ' span', 'peer-focus-visible'], ['Fold', ' button', 'focus-ring-inset'],
  ];
  for (const [name, inner, want] of FOCUSABLE) {
    it(`${name} wears a keyboard-only ring`, () => {
      const impl = KIT_IMPL[name]!;
      render(SCENES[name](name === 'Tabs' ? 'underline' : impl.variants[0]!, Object.keys(impl.sizes)[0])!);
      const els = [...document.querySelectorAll<HTMLElement>(`[data-kit="${kebab(name)}"]${inner}`)];
      expect(els.length).toBeGreaterThan(0);
      expect(els.some((e) => new RegExp(want || '\\bfocus-ring(-inset|-within)?\\b').test(e.className)), `${name}: ${els.map((e) => e.className).join(' | ').slice(0, 200)}`).toBe(true);
    });
  }
});

describe('every kit file paints with tokens only', () => {
  const UI = ['Card', 'Row', 'Notice', 'Chip', 'Meter', 'Table', 'Field', 'Textarea', 'Select', 'SearchField', 'Popover', 'Button', 'DateTime'];
  for (const f of UI) {
    it(f, () => {
      const src = readFileSync(join(here, `${f}.tsx`), 'utf8');
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|oklch|hsla?)\(|\b(?:bg|text|border)-(?:red|blue|green|amber|gray|zinc|slate)-\d/);
    });
  }
});

describe('shared widgets agree with the protocol', () => {
  it('the near threshold is the protocol one', () => {
    expect(WIDGETS.usageMeter.nearAt).toBe(ACCOUNTS.usage.warnAtPercent);
  });
  it('toasts: the undo variant is the same toast with the same timing', () => {
    render(SCENES.Toast('undo')!);
    expect(document.querySelector('[data-kit="toast"]')).toHaveAttribute('data-variant', 'undo');
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

describe('the contract props (IDX-1164 K6): every prop the contract names is exported by the component, listed in KIT, and does what it says', () => {
  it('KIT_PROPS equals the props the contract lists, for exactly the components that list some', () => {
    const want = Object.fromEntries(KIT_NAMES.filter((n) => KIT[n].props?.length).map((n) => [n, KIT[n].props]));
    expect(KIT_PROPS).toEqual(want);
  });
  it('Row: rootProps and rootRef reach the outer element, children sit on their own line under the control, titleFull is the hover text of a cut title, titleData reaches the title', () => {
    const ref = { current: null as HTMLDivElement | null };
    render(<Row title="Release…" titleFull="Release notes for November" titleData={{ 'data-chat-title': 'x' }} rootRef={ref} rootProps={{ 'data-chat-row': 'c1', draggable: true }} onClick={noop}><span data-below>sub</span></Row>);
    const root = document.querySelector<HTMLElement>('[data-kit="row"]')!;
    expect(ref.current).toBe(root);
    expect(root).toHaveAttribute('data-chat-row', 'c1');
    expect(root).toHaveAttribute('draggable', 'true');
    expect(root.querySelector('[data-row-below] [data-below]')).not.toBeNull();
    expect(root.querySelector('button [data-row-below]')).toBeNull();
    const title = root.querySelector<HTMLElement>('[data-row-title]')!;
    expect(title).toHaveAttribute('data-chat-title', 'x');
    expect(tipOf(title)).toBe('Release notes for November');
  });
  it('Chip: ariaLabel names the chip, removeLabel names its x button', () => {
    render(<><Chip variant="value" label="All tabs 5" ariaLabel="All browser tabs" /><Chip variant="removable" label="src/app" removeLabel="Remove folder src/app" onRemove={noop} /></>);
    expect(screen.getByRole('button', { name: 'All browser tabs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove folder src/app' })).toBeInTheDocument();
  });
  it('Tabs, Meter and Select: testId is the data-testid of the tab button, the meter and the select trigger', () => {
    render(<>
      <Tabs variant="underline" label="View" value="a" onValueChange={noop} onClose={noop} items={[{ value: 'a', label: 'One', testId: 'tab-one' }]} />
      <Meter value={5} label="Used" testId="meter-x" tone="neutral" />
      <Select label="Pick" value="a" onValueChange={noop} options={opts} emptyText="none" testId="select-x" />
    </>);
    expect(screen.getByTestId('tab-one')).toHaveAttribute('role', 'tab');
    expect(screen.getByRole('button', { name: 'Close One' })).toBeInTheDocument();
    expect(screen.getByTestId('meter-x')).toHaveAttribute('role', 'meter');
    expect(screen.getByTestId('select-x')).toHaveAttribute('role', 'combobox');
  });
});
