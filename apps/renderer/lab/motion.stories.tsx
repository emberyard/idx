import { useRef, useState, type TransitionEvent } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, Dialog, DropdownMenu, Fold, Popover, Row, Tabs } from '../src/ui';
import { ToastViewport, toast } from '../src/ui/Toast';

/**
 * One page of every desktop motion, so it can be recorded later.
 * Record it twice: as it is, and again with prefers-reduced-motion. Fades stay short. Travel and scale do not play.
 * Nothing here is a press scale. A pressed button is a fill.
 */
function MotionPage() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [popOpen, setPopOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [tab, setTab] = useState<'one' | 'two'>('one');
  const [rows, setRows] = useState<string[]>(['First', 'Second', 'Third']);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [caretOut, setCaretOut] = useState(false);
  const remove = (name: string) => (e: TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== 'opacity') return;
    setRows((list) => list.filter((row) => row !== name));
    setLeaving(null);
  };
  return (
    <div className="flex flex-col items-start gap-6 bg-background p-6 text-foreground">
      <p className="type-meta text-muted-foreground">Record this page twice. The second time, turn on prefers-reduced-motion.</p>

      <section className="flex flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">Button press</p>
        <Button aria-pressed={pressed} onClick={() => setPressed((on) => !on)}>{pressed ? 'Pressed' : 'Press'}</Button>
      </section>

      <section className="flex flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">Menu, popover, dialog, toast</p>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu label="Motion menu" open={menuOpen} onOpenChange={setMenuOpen}
            entries={[{ kind: 'item', id: 'one', label: 'One', onSelect: () => setMenuOpen(false) }]}
            trigger={(p) => <Button {...p} variant="secondary">Menu</Button>} />
          <Button ref={anchor} variant="secondary" onClick={() => setPopOpen((on) => !on)}>Popover</Button>
          <Popover open={popOpen} onOpenChange={setPopOpen} anchorRef={anchor} label="Motion popover">
            <p className="type-ui p-3">A note, in and out.</p>
          </Popover>
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>Dialog</Button>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title="Motion dialog">
            <p className="type-ui">The panel eases in. Closing plays the exit.</p>
          </Dialog>
          <Button variant="secondary" onClick={() => toast({ title: 'Saved' })}>Toast</Button>
          <ToastViewport />
        </div>
      </section>

      <section className="flex w-64 flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">Fold</p>
        <Fold label="A fold">The body eases open and closed.</Fold>
      </section>

      <section className="flex w-64 flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">Tabs</p>
        <Tabs label="Motion tabs" value={tab} onValueChange={setTab}
          items={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} />
        <div key={tab} className="tab-in">
          <p className="type-ui">{tab === 'one' ? 'First panel' : 'Second panel'}</p>
        </div>
      </section>

      <section className="flex w-72 flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">List insert and remove</p>
        {rows.map((name) => {
          const gone = leaving === name;
          return (
            <Row key={name} title={name} className={gone ? 'row-leave' : 'rail-in row-leave'}
              trailing={<Button size="xs" variant="quiet" onClick={() => setLeaving(name)}>Remove</Button>}
              {...(gone ? { rootProps: { 'data-leaving': '', onTransitionEnd: remove(name) } } : {})} />
          );
        })}
        <Button size="sm" variant="secondary" onClick={() => setRows((list) => [`Row ${list.length + 1}`, ...list])}>Insert</Button>
      </section>

      <section className="flex flex-col items-start gap-2">
        <p className="type-meta text-muted-foreground">Streaming caret</p>
        <p className="relative inline-block type-ui pr-2">
          A streaming reply
          <span aria-hidden className={caretOut ? 'stream-caret-out' : 'stream-caret'} />
        </p>
        <Button size="sm" variant="quiet" onClick={() => setCaretOut((on) => !on)}>{caretOut ? 'Show caret' : 'Caret leaves'}</Button>
      </section>
    </div>
  );
}

const meta = { title: 'Motion' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Motion: Story = { render: () => <MotionPage /> };
