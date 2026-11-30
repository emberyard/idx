import { limitBar } from '@idx/protocol/limit-view';
import { KIT, expectedImpl, kitFor, size, type KitName } from '@idx/tokens';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Badge, Button, Card, Check, Chip, EmptyState, Field, IconButton, Input, KIT_IMPL, Loader, Meter, Notice, Row, SearchField, Segmented, Select, Sheet, Skeleton, Switch, Tab,
  Tabs, Textarea, Toast, type BadgeVariant, type ButtonVariant, type CardVariant, type ChipVariant, type IconButtonVariant, type NoticeVariant, type RowSize, type RowVariant,
} from './index';

// IDX-1164 (K4): the phone web kit equals the shared contract in @idx/tokens (`KIT`) for the `phone-web` surface, and every component draws what the contract says:
// its `data-kit` / `data-variant` / `data-size` marks, a 44 pt target for every interactive kind, and the one 2 px focus ring.
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../styles.css'), 'utf8');
const kebab = (n: string) => n.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
const noop = () => {};
const opts = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }] as const;

/** One scene per kit name: variant (and size) in, the element out. */
const SCENES: Partial<Record<KitName, (variant: string, sz?: string) => ReactElement>> = {
  Button: (v, s) => <Button variant={v as ButtonVariant} size={s as 'regular'}>Label</Button>,
  IconButton: (v) => <IconButton variant={v as IconButtonVariant} aria-label="Icon"><span /></IconButton>,
  Input: () => <Input aria-label="Name" />,
  SearchField: () => <SearchField icon={<span />} value="" onChange={noop} aria-label="Find" />,
  Textarea: (v) => <Textarea variant={v as 'plain'} aria-label="Notes" />,
  Select: () => <Select aria-label="Pick" defaultValue="a">{opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select>,
  Field: () => <Field label="Name"><Input /></Field>,
  Switch: () => <Switch label="On" checked={false} onChange={noop} />,
  Check: () => <Check label="Tick" checked={false} onChange={noop} />,
  Segmented: () => <Segmented label="Mode" value="a" options={opts} onChange={noop} />,
  Tabs: (v) => <Tabs label="Tabs" variant={v as 'segmented'}><Tab href="#/" current label="Inbox" name="Inbox" icon={<span />} /></Tabs>,
  Row: (v, s) => <Row variant={v as RowVariant} size={s as RowSize}>x</Row>,
  Card: (v) => <Card variant={v as CardVariant}>x</Card>,
  Notice: (v) => <Notice variant={v as NoticeVariant}>x</Notice>,
  Badge: (v) => <Badge variant={v as BadgeVariant}>x</Badge>,
  Chip: (v) => <Chip variant={v as ChipVariant}>x</Chip>,
  Meter: (v) => <Meter variant={v as 'bar'} bar={limitBar({ percent: 95 })} label="Used" />,
  Sheet: (v) => <Sheet variant={v as 'action'} onClose={noop}>x</Sheet>,
  Toast: (v) => <Toast variant={v as 'info'}>x</Toast>,
  EmptyState: (v) => <EmptyState variant={v as 'page'}>x</EmptyState>,
  Loader: () => <Loader />,
  Skeleton: (v) => <Skeleton variant={v as 'rows'} rows={2} label="Loading" />,
};
afterEach(() => cleanup());

describe('phone web kit equals the contract', () => {
  it('KIT_IMPL is exactly KIT restricted to the phone-web surface (names, variants, pt sizes)', () => {
    expect(KIT_IMPL).toEqual(expectedImpl('phone-web'));
    expect(Object.keys(KIT_IMPL).sort()).toEqual([...kitFor('phone-web')].sort());
  });
  it('a variant added on one side only is caught (the comparison is strict)', () => {
    expect({ ...KIT_IMPL, Button: { ...KIT_IMPL.Button!, variants: [...KIT_IMPL.Button!.variants, 'outline'] } }).not.toEqual(expectedImpl('phone-web'));
  });
  it('the Button sizes are 44 and 50 and the Row sizes 56 and 64 (the iPhone steps)', () => {
    expect(KIT_IMPL.Button!.sizes).toEqual({ regular: 44, big: 50 });
    expect(KIT_IMPL.Row!.sizes).toEqual({ md: 56, lg: 64 });
  });
});

for (const name of kitFor('phone-web')) {
  const impl = KIT_IMPL[name]!;
  const sizes = Object.keys(impl.sizes);
  describe(`${name}: every variant renders its marks`, () => {
    for (const variant of impl.variants) {
      for (const sz of sizes.length && ['Button', 'Row'].includes(name) ? sizes : [undefined]) {
        it(`${variant}${sz ? ` / ${sz}` : ''}`, () => {
          const scene = SCENES[name];
          expect(scene, `${name} has no scene`).toBeDefined();
          render(scene!(variant, sz));
          const el = document.querySelector<HTMLElement>(`[data-kit="${kebab(name)}"][data-variant="${variant}"]`);
          expect(el, `[data-kit="${kebab(name)}"][data-variant="${variant}"]`).not.toBeNull();
          if (sz) expect(el, 'data-size').toHaveAttribute('data-size', sz);
        });
      }
    }
  });
}

describe('every interactive kind is at least 44 pt', () => {
  const touch = Number.parseFloat((size as Record<string, string>)['phone-touch']!);
  it('the touch size token is 44', () => expect(touch).toBe(44));
  it('the contract says 44 for every kind on the phone', () => { for (const n of kitFor('phone-web')) expect(KIT[n].minTarget.phone, n).toBe(44); });
  it('the contract sizes of the interactive kinds that draw a height are 44 or more', () => {
    for (const n of ['Button', 'IconButton', 'Input', 'SearchField', 'Select', 'Check', 'Textarea', 'Row'] as const) {
      for (const [k, v] of Object.entries(KIT_IMPL[n]!.sizes)) expect(v, `${n} ${k}`).toBeGreaterThanOrEqual(44);
    }
  });
  for (const sel of ['.btn', '.icon-btn', '.round-btn', '.field', '.seg', '.chip', '.link-btn', '.check-row']) {
    it(`${sel} declares its height from --touch`, () => {
      const re = new RegExp(`^[^{\\n]*${sel.replace('.', '\\.')}[ ,][^{\\n]*\\{[^}]*(?:min-)?(?:height|width): var\\(--touch\\)`, 'm');
      expect(css, sel).toMatch(re);
    });
  }
  it('the search input and the switch row are 44 pt too', () => {
    expect(css).toMatch(/\.search input \{[^}]*min-height: var\(--touch\)/);
    expect(css).toMatch(/\.row \{[^}]*min-height: var\(--idx-size-phone-row\)/);
  });
});

describe('focus by keyboard is the one 2 px ring', () => {
  it('the focus ring token is 2 px, drawn by :focus-visible from the focus tokens', () => {
    expect(Number.parseFloat(size['focus-ring'])).toBe(2);
    expect(css).toMatch(/:focus-visible \{ outline: var\(--idx-size-focus-ring\) solid var\(--idx-ring\); outline-offset: var\(--idx-size-focus-offset\); \}/);
  });
});

describe('screen reader names and keyboard order of the kit', () => {
  it('an icon button needs a name and is a real button', () => {
    render(<IconButton aria-label="Send"><span /></IconButton>);
    expect(document.querySelector('button')!.getAttribute('aria-label')).toBe('Send');
  });
  it('a Switch is a checkbox with role switch inside a label that carries its name', () => {
    render(<Switch label="Alerts" checked={false} onChange={noop} />);
    const sw = document.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(sw.closest('label')!.textContent).toContain('Alerts');
  });
  it('Segmented is a radiogroup with one tab stop and arrow keys that move the choice', () => {
    let picked = '';
    render(<Segmented label="Mode" value="a" options={opts} onChange={(v) => { picked = v; }} />);
    const radios = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1]);
    radios[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(picked).toBe('b');
  });
  it('a Sheet is a modal alertdialog that closes on its backdrop and not on a tap inside', () => {
    let closed = 0;
    render(<Sheet onClose={() => { closed += 1; }} aria-label="Ask"><button type="button">in</button></Sheet>);
    const panel = document.querySelector<HTMLElement>('[data-kit="sheet"]')!;
    expect(panel.getAttribute('role')).toBe('alertdialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    panel.click();
    expect(closed).toBe(0);
    document.querySelector<HTMLElement>('[data-kit="sheet-backdrop"]')!.click();
    expect(closed).toBe(1);
  });
  it('the Meter is a progressbar with a name and a value', () => {
    render(<Meter bar={limitBar({ percent: 58 })} label="Claude 5 hour" />);
    const bar = document.querySelector('[role="meter"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('58');
    expect(bar.getAttribute('aria-label')).toBe('Claude 5 hour');
  });
});
