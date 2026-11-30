import { ACCOUNTS, MODELS } from '#config';
import { Bell, Plus, Settings } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Badge, Button, Card, Check, Chip, DateRange, Dialog, DropdownMenu, EmptyState, Field, FoldHeader, IconButton, InlineCode,
  Input, Kbd, Listbox, Loader, Meter, Notice, Popover, Radio, RadioGroup, Row, SearchField, Segmented, Select, Skeleton,
  StatusGlyph, Switch, Table, Tabs, Td, Textarea, TextLink, Th, Tooltip, Tr, useFold,
} from '../src/ui';
import { ToastViewport, toast, useToasts } from '../src/ui/Toast';

/**
 * One story per kit part. Hover and focus are real pointer and keyboard states: the node is marked
 * `data-force` and the picture script hovers or focuses it. Disabled and error are the component's own props.
 */
type Mode = 'default' | 'hover' | 'focus' | 'disabled' | 'error';

function Hold({ mode, children }: { mode: Mode; children: ReactNode }) {
  const force = mode === 'hover' ? 'hover' : mode === 'focus' ? 'focus-visible' : undefined;
  return <div data-force={force} data-lab-mode={mode} className="flex flex-col items-start gap-3 bg-background p-6 text-foreground">{children}</div>;
}

const opts = [{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev' }];
const near = ACCOUNTS.usage.warnAtPercent;

function Buttons({ mode }: { mode: Mode }) {
  const off = mode === 'disabled';
  return (
    <Hold mode={mode}>
      <Button disabled={off} autoFocus={mode === 'focus'}><Plus aria-hidden />Label</Button>
      <IconButton label="Settings" disabled={off}><Settings aria-hidden /></IconButton>
    </Hold>
  );
}
function Fields({ mode }: { mode: Mode }) {
  const off = mode === 'disabled';
  const bad = mode === 'error';
  const [q, setQ] = useState('tokens');
  return (
    <Hold mode={mode}>
      <Input aria-label="Name" defaultValue="api-server" disabled={off} aria-invalid={bad || undefined} autoFocus={mode === 'focus'} className="w-56" />
      <SearchField label="Search" value={q} onValueChange={setQ} disabled={off} className="w-56" />
      <Textarea aria-label="Note" defaultValue="A short note." disabled={off} aria-invalid={bad || undefined} className="w-56" />
      <Select label="Branch" value="main" onValueChange={() => {}} options={opts} emptyText="None" disabled={off} invalid={bad} className="w-56" />
      <Field label="Name" {...(bad ? { error: 'Use a single word.' } : {})}>
        {(c) => <Input {...c} defaultValue={bad ? 'api server' : 'api-server'} disabled={off} className="w-56" />}
      </Field>
    </Hold>
  );
}
function Choices({ mode }: { mode: Mode }) {
  const off = mode === 'disabled';
  return (
    <Hold mode={mode}>
      <Check aria-label="Pin" defaultChecked disabled={off} autoFocus={mode === 'focus'} />
      <Switch aria-label="Hints" defaultChecked disabled={off} />
      <Switch aria-label="Hints off" disabled={off} />
      <RadioGroup label="Size">
        <Radio name="size" value="md" defaultChecked disabled={off}>Medium</Radio>
        <Radio name="size" value="sm" disabled={off}>Small</Radio>
      </RadioGroup>
    </Hold>
  );
}
function Marks({ mode }: { mode: Mode }) {
  return (
    <Hold mode={mode}>
      <Badge tone={mode === 'error' ? 'danger' : 'neutral'}>{mode === 'error' ? 'Failed' : 'Neutral'}</Badge>
      <Chip variant="filter" label="Filter" disabled={mode === 'disabled'} />
      <Chip variant="status" label={mode === 'error' ? 'Failed' : 'Done'} tone={mode === 'error' ? 'danger' : 'ok'} />
      <Chip variant="risk" label={mode === 'error' ? 'High risk' : 'Low risk'} tone={mode === 'error' ? 'danger' : 'quiet'} />
      <Kbd keys="cmd+k" />
      <StatusGlyph kind={mode === 'error' ? 'error' : 'done'} label={mode === 'error' ? 'Failed' : 'Done'} />
      <InlineCode text="pnpm test" />
    </Hold>
  );
}
function Surfaces({ mode }: { mode: Mode }) {
  return (
    <Hold mode={mode}>
      <Card title="Card"><p className="type-ui text-muted-foreground">The next step is loading.</p></Card>
      <Row title="A row" description="Second line" selected={mode === 'focus'} disabled={mode === 'disabled'} />
      <Notice variant={mode === 'error' ? 'error' : 'info'} title={mode === 'error' ? 'Could not save' : 'Note'}>One line of detail.</Notice>
      <EmptyState icon={Bell} title="Nothing here yet" />
      <Meter label="Week" value={mode === 'error' ? 100 : near / 2} tone={mode === 'error' ? 'reached' : 'auto'} />
      <Loader className="size-icon" />
      <Skeleton className="h-8 w-48" />
    </Hold>
  );
}
function TableDemo() {
  return (
    <Hold mode="default">
      <Table label="Files">
        <thead><Tr><Th>File</Th><Th>Lines</Th></Tr></thead>
        <tbody><Tr><Td>theme.ts</Td><Td>12</Td></Tr></tbody>
      </Table>
    </Hold>
  );
}
function FoldDemo({ mode }: { mode: Mode }) {
  const fold = useFold('lab-fold', mode !== 'default');
  return (
    <Hold mode={mode}>
      <FoldHeader fold={fold}>Work</FoldHeader>
      {fold.open ? <p className="type-ui text-muted-foreground">The step is open.</p> : null}
    </Hold>
  );
}
function Layers({ mode }: { mode: Mode }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(mode !== 'default' && mode !== 'disabled');
  return (
    <Hold mode={mode}>
      <Dialog open={open && mode !== 'hover'} onOpenChange={setOpen} title="Rename" description="A short name.">
        <div className="p-4"><Button variant="secondary" onClick={() => setOpen(false)}>Close</Button></div>
      </Dialog>
      <Button ref={anchor} variant="secondary" disabled={mode === 'disabled'} onClick={() => setOpen(true)}>Open dialog</Button>
      {/* A popover or menu never opens over an open dialog: the dialog is modal. */}
      <Popover open={mode === 'hover'} onOpenChange={() => {}} anchorRef={anchor} label="Details">
        <p className="type-ui p-3">A popover on the menu shadow.</p>
      </Popover>
      <Tooltip label="Settings"><IconButton label="Settings"><Settings aria-hidden /></IconButton></Tooltip>
      <DropdownMenu label="Chat menu" open={mode === 'hover'} entries={[{ kind: 'item', id: 'pin', label: 'Pin', icon: Settings, onSelect: () => {} }]} />
      <Listbox id="lab-projects" label="Projects" options={opts} activeId="main" onActiveChange={() => {}} onSelect={() => {}} emptyText="None" />
    </Hold>
  );
}
function Nav({ mode }: { mode: Mode }) {
  const [tab, setTab] = useState('chat');
  const [seg, setSeg] = useState('ask');
  return (
    <Hold mode={mode}>
      <Tabs label="Sections" items={[{ value: 'chat', label: 'Chat' }, { value: 'files', label: 'Files' }]} value={tab} onValueChange={setTab} />
      <Segmented label="Mode" options={[{ value: 'ask', label: 'Ask' }, { value: 'edit', label: 'Edit' }]} value={seg} onValueChange={setSeg} />
      <DateRange label="When" from="2026-11-01" to="2026-11-13" triggerLabel="1 Nov – 13 Nov" onChange={() => {}} />
      <TextLink>A link</TextLink>
    </Hold>
  );
}
function ToastDemo() {
  useEffect(() => {
    const have = useToasts.getState().items;
    if (!have.some((t) => t.title === 'Saved')) toast({ title: 'Saved', description: 'The draft is on this Mac.', tone: 'neutral', durationMs: 120_000 });
    if (!have.some((t) => t.title === 'Needs you')) toast({ title: 'Needs you', tone: 'attn', durationMs: 120_000 });
    if (!have.some((t) => t.title === 'Could not save')) toast({ title: 'Could not save', description: 'The file is in use.', tone: 'error', durationMs: 120_000 });
  }, []);
  return (
    <Hold mode="default">
      {/* The product stack clears the top bar. This frame is that bar, so the picture shows the real corner, with no position override. */}
      <div aria-hidden className="h-topbar w-full border-b border-border" />
      <Button variant="secondary" onClick={() => toast({ title: 'Saved' })}><Bell aria-hidden />Show notice</Button>
      <ToastViewport />
    </Hold>
  );
}
function SentenceOnly() {
  return (
    <Hold mode="error">
      <Field label="Name" error="Use a single word.">
        {(c) => <Input {...c} defaultValue="api server" className="w-56" />}
      </Field>
    </Hold>
  );
}

const meta = { title: 'Kit' } satisfies Meta;
export default meta;
type Story = StoryObj;

const part = (render: () => ReactElement): Story => ({ render });

export const ButtonDefault: Story = part(() => <Buttons mode="default" />);
export const ButtonHover: Story = part(() => <Buttons mode="hover" />);
export const ButtonFocus: Story = part(() => <Buttons mode="focus" />);
export const ButtonDisabled: Story = part(() => <Buttons mode="disabled" />);

export const FieldDefault: Story = part(() => <Fields mode="default" />);
export const FieldHover: Story = part(() => <Fields mode="hover" />);
export const FieldFocus: Story = part(() => <Fields mode="focus" />);
export const FieldDisabled: Story = part(() => <Fields mode="disabled" />);
export const FieldError: Story = part(() => <Fields mode="error" />);
export const FieldSentence: Story = part(() => <SentenceOnly />);

export const ChoiceDefault: Story = part(() => <Choices mode="default" />);
export const ChoiceHover: Story = part(() => <Choices mode="hover" />);
export const ChoiceFocus: Story = part(() => <Choices mode="focus" />);
export const ChoiceDisabled: Story = part(() => <Choices mode="disabled" />);

export const MarkDefault: Story = part(() => <Marks mode="default" />);
export const MarkError: Story = part(() => <Marks mode="error" />);
export const MarkDisabled: Story = part(() => <Marks mode="disabled" />);

export const SurfaceDefault: Story = part(() => <Surfaces mode="default" />);
export const SurfaceError: Story = part(() => <Surfaces mode="error" />);
export const SurfaceDisabled: Story = part(() => <Surfaces mode="disabled" />);

export const TableDefault: Story = part(() => <TableDemo />);
export const FoldDefault: Story = part(() => <FoldDemo mode="default" />);
export const FoldOpen: Story = part(() => <FoldDemo mode="focus" />);

export const LayerDefault: Story = part(() => <Layers mode="default" />);
export const LayerOpen: Story = part(() => <Layers mode="focus" />);
export const LayerDisabled: Story = part(() => <Layers mode="disabled" />);

export const NavDefault: Story = part(() => <Nav mode="default" />);
export const ToastDefault: Story = part(() => <ToastDemo />);

/** Long Gemini ids stay inside the 320 px model menu. */
function LongModelMenu() {
  const id = 'gemini-2.5-pro-preview-06-05-thinking-exp-01-21';
  return (
    <div className="w-96 bg-background p-4 text-foreground">
      <DropdownMenu label="Model" shape="model" open entries={[
        { kind: 'item', id: 'auto', label: MODELS.autoLabel, description: MODELS.autoHint.claude('Claude Opus'), checked: true, onSelect: () => {} },
        { kind: 'item', id: 'long', label: 'Gemini 2.5 Pro', code: id, onSelect: () => {} },
      ]} trigger={(p) => <Button {...p}>Model</Button>} />
    </div>
  );
}
export const ModelMenuLong: Story = part(() => <LongModelMenu />);
/** The picture script focuses the button, so the tooltip is open in the shot. */
export const TooltipOpen: Story = part(() => (
  <div data-force="focus-visible" className="bg-background p-16 pt-8">
    <Tooltip label="Settings" side="bottom"><IconButton label="Settings"><Settings aria-hidden /></IconButton></Tooltip>
  </div>
));
