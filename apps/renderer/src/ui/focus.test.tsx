// ticket 1175 (polish R12): the ONE keyboard focus ring. A look check: runs per change only when its files change, and in the daily run.
// jsdom cannot compute an outline, so this checks the class on every interactive element of each primitive and the CSS text of the three
// utilities; the real computed outline is asserted in scripts/live/hover-shift.mjs.
import { COLOR_ROLES, size } from '@idx/tokens';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useFocusTrap } from './focus';
import { Button, type ButtonVariant, IconButton } from './Button';
import { Check } from './Check';
import { Dialog } from './Dialog';
import { Fold } from './Fold';
import { Input } from './Input';
import { Listbox } from './Listbox';
import { Segmented } from './Segmented';
import { Switch } from './Switch';

const RING = /(?:^|\s)(focus-ring|focus-ring-inset|focus-ring-within)(?=\s|$)/;
const SWITCH_RING = 'peer-focus-visible:outline-(length:--idx-size-focus-ring)';
const noOldRing = (el: Element) => expect(el.className, `${el.tagName} must not use focus-visible:ring-2`).not.toMatch(/focus(?:-visible)?:ring-2/);
const hasRing = (el: Element) => { noOldRing(el); expect(el.className, `${el.tagName}.${el.className}`).toMatch(RING); };

function Trap() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  return (
    <div ref={ref}>
      <input type="hidden" />
      <div hidden><button type="button">Hidden</button></div>
      <div aria-hidden="true"><button type="button">Ignored</button></div>
      <button type="button">Visible</button>
    </div>
  );
}

it('a focus trap skips a hidden input and anything inside a hidden subtree', () => {
  render(<Trap />);
  expect(screen.getByRole('button', { name: 'Visible' })).toHaveFocus();
});

describe('every primitive uses the shared focus ring (ticket 1175 R12)', () => {
  const variants: ButtonVariant[] = ['primary', 'outline', 'ghost', 'ghost-muted', 'secondary', 'destructive'];
  for (const v of variants) {
    it(`Button ${v}`, () => {
      render(<Button variant={v}>Go</Button>);
      hasRing(screen.getByRole('button', { name: 'Go' }));
    });
  }
  it('IconButton, every size and shape', () => {
    render(<>
      <IconButton label="a" size="md">i</IconButton><IconButton label="b" size="sm">i</IconButton>
      <IconButton label="c" size="xs">i</IconButton><IconButton label="d" shape="round">i</IconButton>
    </>);
    for (const n of ['a', 'b', 'c', 'd']) hasRing(screen.getByRole('button', { name: n }));
  });
  it('Input', () => {
    render(<><Input aria-label="one" /><Input aria-label="two" size="sm" /></>);
    hasRing(screen.getByLabelText('one'));
    hasRing(screen.getByLabelText('two'));
    expect(screen.getByLabelText('one').className).toContain('hover:border-(--idx-field-border-hover)');
    expect(screen.getByLabelText('one').className).toContain('hover:bg-overlay-hover');
  });
  it('Check: the label draws the ring when the input has keyboard focus', () => {
    const { container } = render(<Check aria-label="c" />);
    const label = container.querySelector('[data-check]')!;
    hasRing(label);
    expect(label.className).toContain('focus-ring-within');
    const box = label.querySelector('span');
    expect(box?.className).toContain('peer-checked:peer-enabled:group-hover/check:bg-primary-hover');
    expect(box?.className).toContain('peer-checked:peer-enabled:group-hover/check:border-primary-hover');
  });
  it('Switch: the track draws the ring through peer-focus-visible', () => {
    const { container } = render(<Switch aria-label="s" />);
    const track = container.querySelector('[data-switch] > span')!;
    noOldRing(track);
    expect(track.className).toContain(SWITCH_RING);
    expect(track.className).toContain('peer-focus-visible:outline-focus');
    expect(track.className).toContain('peer-focus-visible:outline-offset-(length:--idx-size-focus-offset)');
  });
  it('Segmented: every segment carries the inset ring', () => {
    render(<Segmented label="m" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onValueChange={() => {}} />);
    for (const r of screen.getAllByRole('radio')) hasRing(r);
  });
  it('Listbox option: focus stays in the owner input, so an option has no ring of its own and never the old ring-2', () => {
    render(<Listbox id="lb" label="Files" options={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} activeId="a" onActiveChange={() => {}} onSelect={() => {}} emptyText="none" />);
    for (const o of screen.getAllByRole('option')) { noOldRing(o); expect(o.className).toContain('aria-selected:bg-overlay-selected'); }
  });
  it('Fold header', () => {
    render(<Fold label="Header">x</Fold>);
    hasRing(screen.getByRole('button', { name: 'Header' }));
  });
  it('Dialog close button', () => {
    render(<Dialog open onOpenChange={() => {}} title="T" closeLabel="Close dialog"><Button>In</Button></Dialog>);
    hasRing(screen.getByRole('button', { name: 'Close dialog' }));
  });
});

describe('the three focus utilities and the tokens they read (ticket 1175 R12)', () => {
  const css = readFileSync(join(__dirname, '..', 'styles.css'), 'utf8');
  const body = (name: string) => {
    const m = new RegExp(`@utility ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(css);
    expect(m, `@utility ${name} is declared in styles.css`).not.toBeNull();
    return m![1]!;
  };
  const OUTLINE = 'outline: var(--idx-size-focus-ring) solid var(--idx-focus)';
  it('focus-ring draws a 2 px focus outline, 2 px outside, on keyboard focus only', () => {
    const b = body('focus-ring');
    expect(b).toContain('&:focus-visible');
    expect(b).toContain(OUTLINE);
    expect(b).toMatch(/outline-offset:\s*var\(--idx-size-focus-offset\)\s*;/);
  });
  it('focus-ring-inset draws it 2 px inside (the negated offset)', () => {
    const b = body('focus-ring-inset');
    expect(b).toContain('&:focus-visible');
    expect(b).toContain(OUTLINE);
    expect(b).toMatch(/outline-offset:\s*calc\(var\(--idx-size-focus-offset\)\s*\*\s*-1\)/);
  });
  it('focus-ring-within draws it on the wrapper when a child has keyboard focus', () => {
    const b = body('focus-ring-within');
    expect(b).toContain('&:has(:focus-visible)');
    expect(css).not.toContain("[data-lab-mode='focus']");
    expect(css).toContain('html[data-focus-kbd]');
    expect(COLOR_ROLES).toContain('field-border-hover');
    expect(b).toContain(OUTLINE);
    expect(b).toMatch(/outline-offset:\s*var\(--idx-size-focus-offset\)/);
  });
  it('the tokens: ring width 2px, offset 2px', () => {
    expect(size['focus-ring']).toBe('2px');
    expect(size['focus-offset']).toBe('2px');
  });
});
