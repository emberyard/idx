import { limitPercentText } from '@idx/protocol/limit-view';
import { ACCOUNTS } from '#config';
import { ArrowUp, Bell, Folder, GitBranch, Plus, Settings, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, Check, Chip, DateRange, DateTime, DropdownMenu, EmptyState, Field, FoldChevron, FoldHeader, FoldToggle, IconButton, Input, Kbd, KIT_PROPS, Listbox, Loader, Meter, Notice, Popover, Radio, RadioGroup, Row, SearchField, Segmented, Select, SegmentedMeter, Skeleton, SkeletonList, SortTh, StatusGlyph, Switch, Table, Tabs, Td, Textarea, TextLink, Th, Tooltip, Tr, useFold } from '..';
import { Dialog } from '../Dialog';
import { DialogFooter } from '../DialogFooter';
import { ToastViewport, toast } from '../Toast';

/**
 * ticket 1164 (wave 3 kit): the kit sheet. Every component, in every variant, size and state, on one page. It is a test-only page (served by `kitsheet.html` in the dev
 * server and read by the picture script; it is not part of the built app and not in any menu). A state that the browser draws only under the pointer or the keyboard
 * (hover, pressed, keyboard focus) is marked `data-force="hover|active|focus-visible"` and the picture script forces that pseudo-state on the real element
 * through the browser's own devtools protocol, so the picture shows what a person sees.
 */
const noop = () => {};
/** Sample meter values from the shared thresholds: a quarter of the near line is fine, the near line itself is near, 100 is reached. */
const NEAR = ACCOUNTS.usage.warnAtPercent;
const FINE = NEAR / 4;
const HALF = NEAR / 2;
type Force = 'hover' | 'active' | 'focus-visible' | undefined;

function Cell({ label, force, children, grow = false }: { label: string; force?: Force; children: ReactNode; grow?: boolean }) {
  return (
    <div className={grow ? 'flex min-w-0 flex-1 flex-col gap-1.5' : 'flex min-w-0 flex-col gap-1.5'}>
      <span className="type-meta text-subtle-foreground">{label}</span>
      <div data-force={force} className="flex min-w-0 items-center">{children}</div>
    </div>
  );
}
function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4" data-kit-sheet-block={title}>
      <div className="flex items-baseline gap-3">
        <h2 className="section-title">{title}</h2>
        {note ? <span className="type-meta text-muted-foreground">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}
const Strip = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-end gap-x-5 gap-y-3">{children}</div>;
const Tag = ({ children }: { children: ReactNode }) => <span className="type-meta w-20 shrink-0 text-muted-foreground">{children}</span>;
const Line = ({ name, children }: { name: string; children: ReactNode }) => <div className="flex items-end gap-3"><Tag>{name}</Tag><Strip>{children}</Strip></div>;

const BUTTON_STATES: Array<[string, Force | 'selected' | 'disabled' | 'busy' | undefined]> = [['rest', undefined], ['hover', 'hover'], ['pressed', 'active'], ['focus', 'focus-visible'], ['selected', 'selected'], ['disabled', 'disabled'], ['busy', 'busy']];
const VARIANTS = ['primary', 'secondary', 'ghost', 'quiet', 'danger'] as const;

function ButtonStates() {
  return (
    <Block title="Button" note="primary, secondary, ghost, quiet, danger; md 32, sm 28, xs 24">
      {VARIANTS.map((v) => (
        <Line key={v} name={v}>
          {BUTTON_STATES.map(([state, mode]) => (
            <Cell key={state} label={state} force={mode === 'selected' || mode === 'disabled' || mode === 'busy' ? undefined : mode}>
              <Button variant={v} aria-pressed={mode === 'selected' ? true : undefined} disabled={mode === 'disabled'} loading={mode === 'busy'}><Plus aria-hidden />Label</Button>
            </Cell>
          ))}
        </Line>
      ))}
      <Line name="sizes">
        {(['md', 'sm', 'xs'] as const).flatMap((s) => VARIANTS.map((v) => <Cell key={`${s}${v}`} label={`${v} ${s}`}><Button variant={v} size={s}>Label</Button></Cell>))}
      </Line>
      <Line name="with a key"><Cell label="primary"><Button variant="primary">Send<Kbd keys="cmd+return" size="sm" tone="on-primary" /></Button></Cell><Cell label="secondary"><Button variant="secondary">Cancel<Kbd keys="escape" size="sm" /></Button></Cell></Line>
    </Block>
  );
}
function IconButtons() {
  return (
    <Block title="IconButton" note="ghost, quiet, subtle, danger; with a tooltip on hover or keyboard focus">
      {(['ghost', 'quiet', 'subtle', 'danger'] as const).map((v) => (
        <Line key={v} name={v}>
          {BUTTON_STATES.slice(0, 6).map(([state, mode]) => (
            <Cell key={state} label={state} force={mode === 'selected' || mode === 'disabled' || mode === 'busy' ? undefined : mode}>
              <IconButton label="Settings" variant={v} aria-pressed={mode === 'selected' ? true : undefined} disabled={mode === 'disabled'}><Settings aria-hidden /></IconButton>
            </Cell>
          ))}
          {(['md', 'sm', 'xs'] as const).map((s) => <Cell key={s} label={s}><IconButton label="Delete" variant={v} size={s}><Trash2 aria-hidden /></IconButton></Cell>)}
        </Line>
      ))}
      <Line name="composer send">
        <Cell label="28, arrow, no disc">
          <div className="composer-surface flex items-center rounded-lg px-2">
            <IconButton label="Send" variant="ghost" size="sm" data-send><ArrowUp aria-hidden /></IconButton>
          </div>
        </Cell>
      </Line>
    </Block>
  );
}
function Fields() {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState('main');
  const options = [{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev' }, { id: 'docs', label: 'docs' }];
  void setOpen; void open;
  return (
    <Block title="Input, SearchField, Textarea, Select, Field" note="same height, edge, radius and ring">
      <Line name="Input">
        {([['rest', undefined], ['hover', 'hover'], ['focus', 'focus-visible']] as const).map(([s, f]) => <Cell key={s} label={s} force={f}><Input aria-label="Name" size="md" placeholder="Name" defaultValue={s === 'rest' ? '' : 'api-server'} className="w-48" /></Cell>)}
        <Cell label="disabled"><Input aria-label="Name" disabled defaultValue="api-server" className="w-48" /></Cell>
        <Cell label="invalid"><Input aria-label="Name" aria-invalid defaultValue="api server" className="w-48" /></Cell>
        <Cell label="sm"><Input aria-label="Name" size="sm" defaultValue="api-server" className="w-48" /></Cell>
      </Line>
      <Line name="DateRange">
        <Cell label="rest"><DateRange label="Range" from="2026-10-31" to="2026-11-07" triggerLabel="31 Oct – 7 Nov" onChange={noop} /></Cell>
        <Cell label="open"><DateRange label="Range" from="2026-10-31" to="2026-11-07" triggerLabel="31 Oct – 7 Nov" onChange={noop} open /></Cell>
      </Line>
      <Line name="DateTime">
        <Cell label="rest"><div className="w-56"><DateTime label="When" value="2026-11-13T14:41" onValueChange={noop} locale="en-GB" /></div></Cell>
        <Cell label="open"><div className="w-56"><DateTime label="When" value="2026-11-13T14:41" onValueChange={noop} locale="en-GB" open /></div></Cell>
        <Cell label="date"><div className="w-56"><DateTime label="When" mode="date" value="2026-11-13" onValueChange={noop} locale="en-GB" /></div></Cell>
        <Cell label="disabled"><div className="w-56"><DateTime label="When" value="2026-11-13T14:41" onValueChange={noop} locale="en-GB" disabled /></div></Cell>
      </Line>
      <Line name="SearchField">
        <Cell label="empty"><div className="w-48"><SearchField label="Search" value="" onValueChange={noop} placeholder="Search chats" /></div></Cell>
        <Cell label="hover" force="hover"><div className="w-48"><SearchField label="Search" value="" onValueChange={noop} placeholder="Search chats" /></div></Cell>
        <Cell label="focus" force="focus-visible"><div className="w-48"><SearchField label="Search" value="release" onValueChange={noop} /></div></Cell>
        <Cell label="loading"><div className="w-48"><SearchField label="Search" value="release" onValueChange={noop} loading /></div></Cell>
        <Cell label="disabled"><div className="w-48"><SearchField label="Search" value="" onValueChange={noop} placeholder="Search chats" disabled /></div></Cell>
        <Cell label="sm"><div className="w-48"><SearchField label="Search" value="" onValueChange={noop} placeholder="Search chats" size="sm" /></div></Cell>
      </Line>
      <Line name="Textarea">
        <Cell label="plain"><Textarea aria-label="Notes" defaultValue="Two lines high at least, then it grows with its text." className="w-64" /></Cell>
        <Cell label="focus" force="focus-visible"><Textarea aria-label="Notes" defaultValue="Keyboard focus." className="w-48" /></Cell>
        <Cell label="invalid"><Textarea aria-label="Notes" aria-invalid defaultValue="Needs a sentence." className="w-48" /></Cell>
        <Cell label="disabled"><Textarea aria-label="Notes" disabled defaultValue="Locked." className="w-48" /></Cell>
        <Cell label="code"><Textarea variant="code" aria-label="Command" defaultValue="pnpm test --filter renderer" className="w-64" /></Cell>
      </Line>
      <Line name="Select">
        <Cell label="rest"><div className="w-48"><Select label="Branch" value={v} onValueChange={setV} options={options} emptyText="None" /></div></Cell>
        <Cell label="hover" force="hover"><div className="w-48"><Select label="Branch" value={v} onValueChange={setV} options={options} emptyText="None" /></div></Cell>
        <Cell label="focus" force="focus-visible"><div className="w-48"><Select label="Branch" value={v} onValueChange={setV} options={options} emptyText="None" /></div></Cell>
        <Cell label="placeholder"><div className="w-48"><Select label="Branch" value={null} onValueChange={setV} options={options} emptyText="None" placeholder="Choose a branch" /></div></Cell>
        <Cell label="invalid"><div className="w-48"><Select label="Branch" value={v} onValueChange={setV} options={options} emptyText="None" invalid /></div></Cell>
        <Cell label="disabled"><div className="w-48"><Select label="Branch" value={v} onValueChange={setV} options={options} emptyText="None" disabled /></div></Cell>
      </Line>
      <Line name="Field">
        <Cell label="help"><div className="w-64"><Field label="Project name" help="Shown in the sidebar.">{(c) => <Input {...c} defaultValue="idx" />}</Field></div></Cell>
        <Cell label="error"><div className="w-64"><Field label="Project name" error="That name is taken.">{(c) => <Input {...c} defaultValue="idx" />}</Field></div></Cell>
      </Line>
    </Block>
  );
}
function Toggles() {
  return (
    <Block title="Switch, Check, Segmented, Tabs, Chip">
      {(['off', 'on'] as const).map((o) => (
        <Line key={o} name={`Switch ${o}`}>
          {([['rest', undefined], ['hover', 'hover'], ['pressed', 'active'], ['focus', 'focus-visible']] as const).map(([s, f]) => <Cell key={s} label={s} force={f}><Switch aria-label="Setting" defaultChecked={o === 'on'} /></Cell>)}
          <Cell label="disabled"><Switch aria-label="Setting" defaultChecked={o === 'on'} disabled /></Cell>
        </Line>
      ))}
      {(['off', 'on'] as const).map((o) => (
        <Line key={o} name={`Check ${o}`}>
          {([['rest', undefined], ['hover', 'hover'], ['focus', 'focus-visible']] as const).map(([s, f]) => <Cell key={s} label={s} force={f}><Check aria-label="Tick" defaultChecked={o === 'on'} /></Cell>)}
          <Cell label="disabled"><Check aria-label="Tick" defaultChecked={o === 'on'} disabled /></Cell>
        </Line>
      ))}
      {(['off', 'on'] as const).map((o) => (
        <Line key={o} name={`Radio ${o}`}>
          {([['rest', undefined], ['hover', 'hover'], ['pressed', 'active'], ['focus', 'focus-visible']] as const).map(([s, f]) => <Cell key={s} label={s} force={f}><Radio aria-label="Pick" name={`sheet-${o}-${s}`} defaultChecked={o === 'on'} /></Cell>)}
          <Cell label="disabled"><Radio aria-label="Pick" name={`sheet-${o}-off`} defaultChecked={o === 'on'} disabled /></Cell>
        </Line>
      ))}
      <Line name="Segmented">
        {(['sm', 'xs'] as const).map((s) => <Cell key={s} label={s}><Segmented label="Mode" size={s} value="b" onValueChange={noop} options={[{ value: 'a', label: 'Ask' }, { value: 'b', label: 'Edits only' }, { value: 'c', label: 'Plan' }, { value: 'd', label: 'Run without asking', disabled: true }]} /></Cell>)}
        <Cell label="hover" force="hover"><Segmented label="Mode" value="a" onValueChange={noop} options={[{ value: 'a', label: 'Ask' }, { value: 'b', label: 'Plan' }]} /></Cell>
      </Line>
      <Line name="Tabs">
        <Cell label="segmented"><Tabs label="View" value="b" onValueChange={noop} items={[{ value: 'a', label: 'Chat' }, { value: 'b', label: 'Changes', badge: 3 }, { value: 'c', label: 'Files' }]} /></Cell>
        <Cell label="underline"><Tabs label="View" variant="underline" value="b" onValueChange={noop} items={[{ value: 'a', label: 'Chat' }, { value: 'b', label: 'Changes' }, { value: 'c', label: 'Files' }]} /></Cell>
        <Cell label="closable"><Tabs label="Open items" variant="underline" value="b" onValueChange={noop} onClose={noop} items={[{ value: 'a', label: 'Plan' }, { value: 'b', label: 'Notes' }, { value: 'c', label: 'Diff' }]} /></Cell>
      </Line>
      {(['filter', 'value', 'removable', 'status', 'risk'] as const).map((v) => (
        <Line key={v} name={`Chip ${v}`}>
          {v === 'status' || v === 'risk' ? (
            (['quiet', 'attn', 'danger', 'ok'] as const).map((t) => <Cell key={t} label={t}><Chip variant={v} tone={t} label={v === 'risk' ? ({ quiet: 'Plan', attn: 'Medium risk', danger: 'High risk', ok: 'Low risk' })[t] : ({ quiet: 'Working', attn: 'Needs you', danger: 'Failed', ok: 'Done' })[t]} /></Cell>)
          ) : (
            <>
              {([['rest', undefined], ['hover', 'hover'], ['pressed', 'active'], ['focus', 'focus-visible']] as const).map(([s, f]) => <Cell key={s} label={s} force={f}><Chip variant={v} label={v === 'value' ? 'Claude' : v === 'removable' ? 'src/app' : 'Needs you'} /></Cell>)}
              <Cell label="selected"><Chip variant={v} label={v === 'value' ? 'Claude' : v === 'removable' ? 'src/app' : 'Needs you'} selected /></Cell>
              <Cell label="disabled"><Chip variant={v} label={v === 'value' ? 'Claude' : v === 'removable' ? 'src/app' : 'Needs you'} disabled /></Cell>
              <Cell label="sm"><Chip variant={v} size="sm" label={v === 'value' ? 'Claude' : v === 'removable' ? 'src/app' : 'Needs you'} /></Cell>
            </>
          )}
        </Line>
      ))}
    </Block>
  );
}
function Rows() {
  return (
    <Block title="Row" note="list 28, nav and setting 32, two-line 40; the whole row is one control">
      {(['list', 'nav', 'setting', 'selectable'] as const).map((v) => (
        <Line key={v} name={v}>
          {([['rest', undefined], ['hover', 'hover'], ['pressed', 'active'], ['focus', 'focus-visible']] as const).map(([s, f]) => (
            <Cell key={s} label={s} force={f}><div className="w-56"><Row variant={v} size={v === 'list' ? 'sm' : 'md'} title="Release notes" meta="2m" leading={<Folder />} onClick={noop} /></div></Cell>
          ))}
          <Cell label="selected"><div className="w-56"><Row variant={v} size={v === 'list' ? 'sm' : 'md'} title="Release notes" meta="2m" leading={<Folder />} selected onClick={noop} /></div></Cell>
          <Cell label="disabled"><div className="w-56"><Row variant={v} size={v === 'list' ? 'sm' : 'md'} title="Release notes" meta="2m" leading={<Folder />} disabled onClick={noop} /></div></Cell>
          <Cell label="loading"><div className="w-56"><Row variant={v} size={v === 'list' ? 'sm' : 'md'} title="Fetching" meta="now" loading onClick={noop} /></div></Cell>
        </Line>
      ))}
      <Line name="two-line">
        <Cell label="rest"><div className="w-64"><Row size="lg" title="Run the cart tests" description="Waiting for your go-ahead" leading={<GitBranch />} meta="12m" onClick={noop} /></div></Cell>
        <Cell label="trailing, on hover" force="hover"><div className="w-64"><Row size="lg" title="Run the cart tests" description="Waiting for your go-ahead" leading={<GitBranch />} meta="12m" onClick={noop} trailing={<IconButton label="More" size="xs" variant="quiet"><Bell aria-hidden /></IconButton>} /></div></Cell>
        <Cell label="long title"><div className="w-56"><Row size="sm" title="Review the whole checkout flow end to end and list every problem you can find" meta="1h" onClick={noop} /></div></Cell>
      </Line>
    </Block>
  );
}
function Containers() {
  return (
    <Block title="Card, Notice, Badge, Table, EmptyState">
      <Line name="Card">
        {(['plain', 'raised'] as const).map((v) => <Cell key={v} label={v}><Card variant={v} className="w-56" title="Usage">Weekly, nearly used up.</Card></Cell>)}
        <Cell label="compact"><Card size="sm" className="w-48">Tighter inside.</Card></Cell>
      </Line>
      <Line name="Notice">
        {(['info', 'warning', 'error', 'action'] as const).map((v) => <Cell key={v} label={v}><div className="w-64"><Notice variant={v} {...(v === 'error' ? { title: 'Limit reached' } : {})} onDismiss={noop}>{v === 'info' ? 'Updated to the new model.' : v === 'warning' ? 'This CLI is older than the tested one.' : v === 'error' ? 'Resets at 14:00.' : 'Choose what to do with the change.'}</Notice></div></Cell>)}
        <Cell label="with action"><div className="w-80"><Notice variant="action" action={<Button size="sm" variant="secondary">Open</Button>}>3 chats are waiting.</Notice></div></Cell>
      </Line>
      <Line name="Badge">{(['neutral', 'ok', 'attn', 'danger'] as const).map((t) => <Cell key={t} label={t}><Badge tone={t}>{t === 'attn' ? '3 waiting' : t === 'ok' ? 'Done' : t === 'danger' ? 'Failed' : 'Beta'}</Badge></Cell>)}</Line>
      <Line name="Table">
        <Cell label="plain, 28"><div className="w-96"><Table label="Costs"><thead><tr><Th sticky>Chat</Th><Th numeric>Tokens</Th><Th numeric>Cost</Th></tr></thead><tbody><Tr><Td sticky>Release notes</Td><Td numeric>{'12,400'}</Td><Td numeric>{'$1.20'}</Td></Tr><Tr aria-selected><Td sticky>Cart tests</Td><Td numeric>{'8,100'}</Td><Td numeric>{'$0.80'}</Td></Tr><Tr><Td sticky>Fix header</Td><Td numeric>{'2,000'}</Td><Td numeric>{'$0.10'}</Td></Tr></tbody></Table></div></Cell>
        <Cell label="sortable, 36"><div className="w-96"><Table label="Costs" variant="sortable" size="md"><thead><tr><SortTh sort="ascending" onSort={noop}>Chat</SortTh><SortTh sort="descending" numeric onSort={noop}>Cost</SortTh><SortTh sort="none" numeric onSort={noop}>Tokens</SortTh></tr></thead><tbody><Tr><Td>Release notes</Td><Td numeric>{'$1.20'}</Td><Td numeric>{'12,400'}</Td></Tr><Tr><Td>Cart tests</Td><Td numeric>{'$0.80'}</Td><Td numeric>{'8,100'}</Td></Tr></tbody></Table></div></Cell>
      </Line>
      <Line name="User bubble">
        <Cell label="quiet, right"><div className="flex w-72 justify-end"><div data-bubble className="max-w-full rounded-xl border border-border px-3 py-2 text-read">Review the checkout flow</div></div></Cell>
      </Line>
      <Line name="Work row">
        <Cell label="closed"><div className="flex items-center gap-1.5 type-meta text-muted-foreground"><FoldChevron open={false} size="sm" />Worked · 2 steps</div></Cell>
        <Cell label="open verb"><div className="flex items-center gap-1.5"><FoldChevron open className="text-foreground" /><span className="type-verb">Read</span><span className="type-ui">cart.ts</span></div></Cell>
      </Line>
      <Line name="Diff gutter">
        <Cell label="wash and sign"><div className="overflow-hidden rounded-lg bg-well type-code text-well-foreground"><div className="bg-diff-add-surface"><span data-diff-gutter className="inline-block w-[1ch] text-center text-diff-add">+</span> return total</div><div className="bg-diff-del-surface"><span data-diff-gutter className="inline-block w-[1ch] text-center text-diff-del">−</span> return sum</div></div></Cell>
      </Line>
      <Line name="EmptyState">
        <Cell label="compact"><div className="w-64"><EmptyState icon={Folder} title="No chats here yet" description="Start one from the box below." compact /></div></Cell>
        <Cell label="page"><div className="flex h-48 w-80 rounded-md border border-border"><EmptyState icon={Folder} title="Nothing to review" description="Changes appear here as the agent works." variant="page" /></div></Cell>
      </Line>
    </Block>
  );
}
function Indicators() {
  return (
    <Block title="Meter, Loader, Skeleton, Kbd, StatusGlyph">
      <Line name="Meter bar">
        {([[FINE, 'ok', 'auto'], [NEAR, 'near', 'auto'], [100, 'reached', 'reached'], [null, 'unknown', 'auto']] as const).map(([n, s, tone]) => <Cell key={s} label={s}><div className="w-48"><Meter value={n} label="Weekly" tone={tone} valueText={n === null ? 'Not reported' : limitPercentText(n)} /></div></Cell>)}
        <Cell label="neutral"><div className="w-48"><Meter tone="neutral" value={100} label="Checklist" valueText="3 of 3" /></div></Cell>
        <Cell label="segmented"><div className="w-48"><SegmentedMeter label="Plan" segments={[{ id: 's', label: '5-hour', value: HALF }, { id: 'w', label: 'Weekly', value: NEAR }, { id: 'x', label: 'Opus', value: null }]} /></div></Cell>
      </Line>
      <Line name="Meter ring">{([[FINE, 'ok', 'auto'], [NEAR, 'near', 'auto'], [100, 'reached', 'reached'], [null, 'unknown', 'auto']] as const).map(([n, s, tone]) => <Cell key={s} label={s}><Meter variant="ring" value={n} label="Context" tone={tone} /></Cell>)}</Line>
      <Line name="Loader"><Cell label="moving"><Loader /></Cell><Cell label="still"><Loader still /></Cell><Cell label="quiet"><Loader quiet /></Cell></Line>
      <Line name="Skeleton"><Cell label="block"><Skeleton className="h-4 w-48" /></Cell><Cell label="rows"><div className="w-48"><SkeletonList rows={2} rowClassName="h-6" /></div></Cell></Line>
      <Line name="Kbd"><Cell label="md"><Kbd keys="cmd+k" /></Cell><Cell label="sm"><Kbd keys="cmd+k" size="sm" /></Cell></Line>
      <Line name="StatusGlyph">{(['approval', 'approval-serious', 'working', 'running', 'done', 'error', 'idle', 'unread'] as const).map((k) => <Cell key={k} label={k}><StatusGlyph kind={k} label={k} /></Cell>)}<Cell label="working, 16 px sidebar ink"><StatusGlyph kind="working" label="Working" box="icon" /></Cell></Line>
    </Block>
  );
}

function FoldPartsStates() {
  const closed = useFold(null, false);
  const open = useFold(null, true);
  return (
    <>
      <Line name="FoldToggle">
        {([['rest', undefined], ['hover', 'hover'], ['focus', 'focus-visible']] as const).map(([st, f]) => <Cell key={st} label={st} force={f}><FoldToggle open={false} onToggle={noop}>More</FoldToggle></Cell>)}
        <Cell label="open"><FoldToggle open onToggle={noop}>Tools (3)</FoldToggle></Cell>
      </Line>
      <Line name="FoldHeader">
        {([['rest', undefined], ['hover', 'hover'], ['focus', 'focus-visible']] as const).map(([st, f]) => <Cell key={st} label={st} force={f}><div className="w-56"><FoldHeader fold={closed}><FoldChevron open={false} />Licences</FoldHeader></div></Cell>)}
        <Cell label="open"><div className="w-56"><FoldHeader fold={open}><FoldChevron open />Licences</FoldHeader></div></Cell>
      </Line>
    </>
  );
}
function Parts() {
  return (
    <Block title="Radio group, Row parts, Chip names, TextLink, Fold parts" note="added after the first kit sheet: now in the contract">
      <Line name="RadioGroup">
        <Cell label="vertical"><RadioGroup label="Account">{['Claude · work', 'Codex · personal', 'Gemini · spare'].map((n, i) => <label key={n} className="flex items-center gap-2 type-ui"><Radio value={n} defaultChecked={i === 0} disabled={i === 2} /><span>{n}</span></label>)}</RadioGroup></Cell>
        <Cell label="horizontal"><RadioGroup label="Where" orientation="horizontal">{['This chat', 'All chats'].map((n, i) => <label key={n} className="flex items-center gap-2 type-ui"><Radio value={n} defaultChecked={i === 0} /><span>{n}</span></label>)}</RadioGroup></Cell>
      </Line>
      <Line name="Row parts">
        <Cell label="titleFull, titleData, rootProps"><div className="w-64"><Row title="Release notes for Nov…" titleFull="Release notes for November" titleData={{ 'data-chat-title': 'c1' }} rootProps={{ 'data-chat-row': 'c1' }} leading={<Folder />} meta="2m" onClick={noop} /></div></Cell>
        <Cell label="sidebar row, 32, weight 400"><div className="w-64"><Row title="Checkout flow" size="md" selected leading={<Folder />} onClick={noop} /></div></Cell>
        <Cell label="children, on its own line"><div className="w-64"><Row title="Run the cart tests" leading={<GitBranch />} meta="12m" onClick={noop}><div className="pl-6 type-meta text-muted-foreground">2 sub-agents running</div></Row></div></Cell>
      </Line>
      <Line name="Chip names">
        <Cell label="ariaLabel"><Chip variant="value" label="All tabs 5" ariaLabel="All browser tabs" /></Cell>
        <Cell label="removeLabel"><Chip variant="removable" label="src/app" removeLabel="Remove folder src/app" onRemove={noop} /></Cell>
      </Line>
      <Line name="TextLink">
        {([['rest', undefined], ['hover', 'hover'], ['focus', 'focus-visible']] as const).map(([st, f]) => <Cell key={st} label={st} force={f}><span className="type-ui text-foreground">Not what you wanted? <TextLink>Use these</TextLink></span></Cell>)}
        <Cell label="inherit"><span className="type-ui text-foreground">Signed in. <TextLink tone="inherit">Sign out</TextLink></span></Cell>
        <Cell label="disabled"><span className="type-ui text-foreground">Unavailable. <TextLink disabled>Retry</TextLink></span></Cell>
      </Line>
      <FoldPartsStates />
      <Line name="testId">
        <Cell label="Tabs, Meter, Select: data-testid"><div className="flex items-center gap-3"><Tabs label="View" value="a" onValueChange={noop} items={[{ value: 'a', label: 'Chat', testId: 'tab-chat' }]} /><div className="w-24"><Meter value={FINE} label="Weekly" testId="meter-weekly" /></div><div className="w-32"><Select label="Branch" value="main" onValueChange={noop} options={[{ id: 'main', label: 'main' }]} emptyText="None" testId="select-branch" /></div></div></Cell>
      </Line>
      <div className="type-meta text-muted-foreground" data-kit-props>{Object.entries(KIT_PROPS).map(([n, p]) => `${n}: ${(p ?? []).join(', ')}`).join('  |  ')}</div>
    </Block>
  );
}

/** The inline components: everything that sits in a page. */
export function KitSheet() {
  return (
    <div data-kit-sheet className="flex min-h-screen flex-col gap-4 bg-background p-6 text-foreground">
      <header className="flex items-baseline gap-4"><h1 className="page-title">Kit sheet</h1><span className="type-meta text-muted-foreground">Every component, variant, size and state. Test page, not shipped.</span></header>
      <div className="grid grid-cols-2 items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4"><ButtonStates /><IconButtons /><Toggles /><Parts /></div>
        <div className="flex min-w-0 flex-col gap-4"><Fields /><Rows /><Containers /><Indicators /></div>
      </div>
    </div>
  );
}

/** The layers: a popover, an open Select, an open menu, a Listbox, a tooltip, toasts, and a danger dialog. */
export function KitOverlays({ dialog = false }: { dialog?: boolean }) {
  const popAnchor = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLButtonElement>(null);
  const [v, setV] = useState('dev');
  useEffect(() => {
    tipRef.current?.focus();
    document.querySelector<HTMLElement>('[data-kit-menu-trigger]')?.click();
    toast({ title: 'Saved', description: 'Your change is in.', tone: 'success' });
    toast({ title: 'Heads up', description: 'This CLI is older than the tested one.', tone: 'warning' });
    toast({ title: 'Could not start', description: 'The CLI exited with code 1.', tone: 'error' });
    toast({ title: 'Allowed', tone: 'neutral', undo: true, action: { label: 'Undo', onClick: noop } });
  }, []);
  return (
    <div data-kit-overlays className="flex min-h-screen flex-col gap-6 bg-background p-6 text-foreground">
      <header className="flex items-baseline gap-4"><h1 className="page-title">Kit layers</h1><span className="type-meta text-muted-foreground">Popover, Select, menu, listbox, tooltip, toast, dialog.</span></header>
      <div className="flex flex-wrap items-start gap-10">
        <Block title="Popover"><Button ref={popAnchor} variant="secondary">Filters</Button><div className="h-56 w-72" /><Popover open onOpenChange={noop} anchorRef={popAnchor} label="Filters" focus="stay" className="w-72 p-3"><Field label="Project">{(c) => <Input {...c} defaultValue="idx" />}</Field><div className="mt-3 flex justify-end gap-2"><Button size="sm" variant="secondary">Reset</Button><Button size="sm">Apply</Button></div></Popover></Block>
        <Block title="Select, open"><div className="w-56"><Select label="Branch" value={v} onValueChange={setV} options={[{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev' }, { id: 'docs', label: 'docs', description: 'docs branch' }, { id: 'lock', label: 'locked', disabled: true }]} emptyText="None" id="kit-select" defaultOpen /></div><div className="h-56 w-72" /></Block>
        <Block title="Menu, open" note="Model menu (shape=model): 200 px, radius xl, popover, check on the right, no selected fill."><DropdownMenu label="Chat" trigger={(p) => <Button variant="secondary" data-kit-menu-trigger {...p}>Chat menu</Button>} entries={[{ kind: 'label', id: 'l', label: 'Chat' }, { kind: 'item', id: 'a', label: 'Rename', onSelect: noop, keys: 'f2' }, { kind: 'item', id: 'b', label: 'Pin', onSelect: noop }, { kind: 'separator', id: 's' }, { kind: 'item', id: 'c', label: 'Delete', onSelect: noop, destructive: true }]} /><div className="h-56 w-72" /><DropdownMenu label="Model" shape="model" open entries={[{ kind: 'label', id: 'cap', label: 'Model · this chat' }, { kind: 'item', id: 'm', label: 'Opus', checked: true, onSelect: noop }]} trigger={(p) => <Button variant="ghost" {...p}>Model</Button>} /></Block>
        <Block title="Listbox"><div className="w-64 rounded-lg border border-border bg-popover shadow-menu"><Listbox id="kit-lb" label="Files" activeId="b" onActiveChange={noop} onSelect={noop} emptyText="None" options={[{ id: 'a', label: 'greet.js', description: 'src' }, { id: 'b', label: 'README.md', description: 'docs' }, { id: 'c', label: 'locked.txt', disabled: true }]} /></div></Block>
        <Block title="Tooltip, on keyboard focus"><div className="pt-8" /><Tooltip label="Settings" keys="cmd+,"><IconButton ref={tipRef} label="Settings" variant="subtle"><Settings aria-hidden /></IconButton></Tooltip><div className="h-24 w-48" /></Block>
      </div>
      <ToastViewport />
      <Dialog open={dialog} onOpenChange={noop} title="Delete this chat?" description="The chat and its changes are removed from this Mac." severity="danger" variant="confirm" closeLabel="Close">
        <DialogFooter><Button variant="secondary" data-dialog-cancel>Cancel</Button><Button variant="danger" solid>Delete</Button></DialogFooter>
      </Dialog>
    </div>
  );
}
