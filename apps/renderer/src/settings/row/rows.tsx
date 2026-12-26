import { ChevronDown, Ellipsis, Info, X, Inbox } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SETTING_HOMES, SETTINGS_NAV, SIMPLER, type SettingsEntryId } from '#config';
import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';
import { cn } from '../../lib/cn';
import { Button, Card as KitCard, Dialog, DialogFooter, DropdownMenu, FoldToggle, IconButton, InlineCode, Input, Kbd, Segmented, Switch, type MenuEntry, Tooltip, EmptyState } from '../../ui';
import { StackContext } from './context';
import { useFoldWanted, useSectionWanted, useSettingReveal } from '../reveal';
import { type Encoding, type HomeValue, useHomeValue } from './homeValue';

const C = SETTINGS_NAV.copy;

/** The words of a row: its label and one line of help come from its home unless the row says otherwise (a row for a CLI card names that CLI). */
function wordsOf(k: string | undefined, label?: string, help?: string, more?: string): { label: string; help: string | undefined; more: string | undefined } {
  const h = k ? SETTING_HOMES[k] : undefined;
  const home = h?.kind === 'setting' ? h : null;
  return { label: label ?? home?.label ?? k ?? '', help: help ?? home?.help, more: more ?? home?.more };
}

/** The page a row is on, so a search result can open its Advanced fold. */
export const PageContext = createContext<SettingsEntryId | null>(null);

/** The title above the groups. A group with the same words does not say them again. */
export const PageTitleContext = createContext<string | null>(null);

/** The slot between the label and the control. When the value differs, the words sit in the row. */
export function ResetSlot({ changed, label, onReset }: { changed: boolean; label: string; onReset(): void }) {
  if (!changed) return <span data-reset-slot />;
  return (
    <span data-reset-slot className="shrink-0">
      <Button size="sm" variant="quiet" data-testid="setting-reset" aria-label={`${C.reset}: ${label}`} onClick={(e) => { e.stopPropagation(); onReset(); }}>
        {C.reset}
      </Button>
    </span>
  );
}

/** A 6 px ink dot after the label: this value is not the default. Ink, never a hue. */
function ChangedDot({ def }: { def: string }) {
  return <Tooltip bare label={C.changed(def)}><span data-reveal="" data-changed-dot role="img" aria-label={C.changed(def)} className="ml-1.5 inline-block size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-foreground/70 align-middle transition-quick" /></Tooltip>;
}

export interface SettingRowProps {
  /** The home key: rendered as `data-setting-key`, found by search and by the reachability test. A row not yet converted (`parts.Row`) has none and is found by its label. */
  k?: string | undefined;
  label?: string;
  /** ticket 1628: a mark after the label (the Beta tag). */
  mark?: ReactNode;
  /** One line, at most 80 characters, ending in a full stop. */
  help?: string | undefined;
  /** Longer words, behind "More" at the end of the help line. */
  more?: ReactNode;
  /** The value differs from its default (a dot after the label and the reset slot). */
  changed?: boolean;
  /** What the default reads as, for the dot's tooltip. */
  defaultLabel?: string;
  onReset?(): void;
  /** An invalid value says so here in place of the help line. */
  error?: string | null | undefined;
  /** Click anywhere on the row to act (a switch). */
  onActivate?(): void;
  /** The control sits under the label, full width (a list). */
  below?: ReactNode;
  disabled?: boolean | undefined;
  /** An unconverted page's own words (any length, any markup), kept until lane L1 / L2 converts the row. */
  legacyHelp?: ReactNode;
  /** The control goes under the label (a wide choice, or a narrow page). */
  stack?: boolean | undefined;
  /** Extra `data-*` attributes (a row of a collection names its item: `data-setting-item`, and the testids the row had before it was converted). */
  attrs?: Readonly<Record<`data-${string}`, string | undefined>> | undefined;
  /** Marks a control that can spend money, delete data, or forget a secret. */
  danger?: boolean;
  children?: ReactNode;
}

/**
 * The frame of every row: label on the left, the control right-aligned in the 760 column, the reset slot between them.
 * Help is one muted line in the row at rest. It is never inserted on hover, so the row does not change height under the pointer.
 * An error replaces that line. Every row keeps the same bottom hairline, including a section that has only one row.
 */
const marked = (k: string | undefined, danger: boolean | undefined): boolean => danger === true || (k !== undefined && (SETTINGS_LOOK.dangerKeys as readonly string[]).includes(k));

export function SettingRow({ k, label, mark, help, more, changed = false, defaultLabel = '', onReset, error, onActivate, below, disabled, legacyHelp, stack: stackProp, attrs, danger, children }: SettingRowProps) {
  const w = wordsOf(k, label, help);
  const stack = useContext(StackContext) || Boolean(stackProp);
  const [open, setOpen] = useState(false);
  const moreId = useId();
  const hasHelp = Boolean(w.help) || Boolean(error) || Boolean(legacyHelp);
  const dangerOn = marked(k, danger);
  // Split rows keep the help in the label's own column, so the control centres against both; a stacked row keeps it under the control.
  const helpLines = legacyHelp && !error ? <div data-setting-help className="col-span-full min-w-0"><LegacyHelp text={legacyHelp} /></div>
    : hasHelp && !legacyHelp ? (
      <p data-setting-help className={cn('col-span-full min-w-0 pt-0.5 type-meta', error ? 'text-danger-text' : 'text-subtle-foreground')}>
        <span>{error ?? (w.help ? <InlineCode text={w.help} /> : null)}</span>
        {!error && (more ?? w.more) ? <MoreIcon open={open} controls={moreId} onToggle={() => setOpen(!open)} /> : null}
      </p>
    ) : null;
  // ticket 2036: a row drawn without a help line keeps its longer words behind the same info mark, after the label.
  const tipOnly = help === '' && !error && Boolean(more ?? w.more);
  return (
    <div data-settings-row {...(k ? { 'data-setting-key': k } : {})} {...attrs} data-setting-label={w.label} data-row-layout={stack ? 'stack' : 'split'} data-row-stacked-by-choice={stackProp ? '' : undefined} data-changed={changed || undefined} data-danger={dangerOn || undefined}
      onClick={onActivate && !disabled ? (e) => { if (!(e.target as HTMLElement).closest('button, a, input, label, [role=menuitem]')) onActivate(); } : undefined}
      data-reveal-group="" className={cn('group/row group/sw relative grid items-center gap-x-3 border-b border-separator px-4 last:border-b-0', hasHelp ? 'min-h-13 py-2' : 'min-h-11 py-1.5',
        stack ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto_auto]', onActivate && !disabled && 'cursor-pointer')}>
      <div className="min-w-0 type-ui text-foreground">
        <span className="font-medium">{w.label}</span>
        {tipOnly ? <MoreIcon open={open} controls={moreId} onToggle={() => setOpen(!open)} /> : null}
        {mark ? <span className="ml-2 inline-flex align-middle empty:hidden">{mark}</span> : null}
        {dangerOn ? <span data-danger-mark className="ml-2 type-meta text-danger-text">{SETTINGS_LOOK.copy.danger}</span> : null}
        {changed ? <ChangedDot def={defaultLabel} /> : null}
        {stack ? null : helpLines}
      </div>
      {onReset ? <ResetSlot changed={changed} label={w.label} onReset={onReset} /> : <span />}
      {children ? <div className={cn('flex min-w-0 items-center justify-end gap-2', stack && 'col-span-2 justify-start')}>{children}</div> : null}
      {stack ? helpLines : null}
      {open && (more ?? w.more) ? <div id={moreId} className="col-span-full pt-1 type-meta text-muted-foreground">{typeof (more ?? w.more) === 'string' ? <InlineCode text={(more ?? w.more) as string} /> : (more ?? w.more)}</div> : null}
      {below ? <div className="col-span-full pt-2">{below}</div> : null}
    </div>
  );
}

/** ticket 1183 r2: the long words of a row sit behind an info mark that shows on hover or focus of the row, not a "More" link on every line. */
function MoreIcon({ open, controls, onToggle }: { open: boolean; controls?: string; onToggle(): void }) {
  return (
    <IconButton label={open ? C.less : C.more} size="xs" variant="quiet" aria-expanded={open} {...(controls ? { 'aria-controls': controls } : {})} onClick={onToggle}
      data-reveal="" data-shown={open ? '' : undefined} className="-my-1.5 ml-1 align-middle transition-quick [&_svg]:size-icon-sm">
      <Info aria-hidden />
    </IconButton>
  );
}

/** An unconverted row's words: up to three lines, then More (as before the framework). */
function LegacyHelp({ text }: { text: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (typeof text !== 'string') return <div className="text-pretty type-meta text-muted-foreground has-[.sr-only]:sr-only">{text}</div>;
  return (
    <div className="type-meta break-words text-muted-foreground">
      <p className={open ? 'text-pretty' : 'line-clamp-3 text-pretty'}>{text}</p>
      {text.length > SIMPLER.copy.descriptionClamp ? <MoreIcon open={open} onToggle={() => setOpen(!open)} /> : null}
    </div>
  );
}

/** What the home value shows at its default, in words, for the changed dot. */
const defaultText = (v: unknown, options?: readonly { value: string; label: string }[]): string => {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (v === null || v === undefined || v === '') return 'Automatic';
  const o = options?.find((x) => x.value === v);
  return o ? o.label : String(v);
};

interface ModelProps<T> {
  k: string;
  label?: string;
  help?: string;
  more?: ReactNode;
  /** The stored value reads differently in the control (null = on). */
  enc?: Encoding<T> | undefined;
  /** A value the page already owns (a group key written by hand). Without it the row reads its home. */
  model?: HomeValue<T> | undefined;
  disabled?: boolean;
  /** No reset slot: the value has no single default to go back to. */
  noReset?: boolean;
  /** `data-testid` of the control itself (the switch, the input, the menu button), kept where a test or a script finds it by id. */
  testId?: string;
}
function useModel<T>({ k, enc, model }: Pick<ModelProps<T>, 'k' | 'enc' | 'model'>): HomeValue<T> {
  const own = useHomeValue<T>(k, enc);
  return model ?? own;
}

export function SwitchRow({ k, label, help, more, enc, model, disabled, noReset, testId, onChange }: ModelProps<boolean> & { onChange?(v: boolean): void }) {
  const m = useModel<boolean>({ k, enc, model });
  const w = wordsOf(k, label, help);
  const set = (v: boolean) => { if (onChange) onChange(v); else m.set(v); };
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} changed={m.changed && !noReset} defaultLabel={defaultText(m.default)} {...(noReset ? {} : { onReset: () => m.reset() })} disabled={disabled || !m.ready}
      onActivate={() => set(!m.value)}>
      <Switch aria-label={w.label} {...(testId ? { 'data-testid': testId } : {})} checked={Boolean(m.value)} disabled={disabled || !m.ready} onChange={(e) => set(e.target.checked)} />
    </SettingRow>
  );
}

export interface Choice<V extends string> { value: V; label: string; hint?: string }

/** At most 4 options of up to 14 characters each; more, or longer, use `SelectRow`. */
export function SegmentedRow<V extends string>({ k, label, help, more, enc, model, disabled, options, onChange, inline = false }: ModelProps<V> & { options: readonly Choice<V>[]; onChange?(v: V): void; /** The choices stay on the label's line, however long. */ inline?: boolean }) {
  const m = useModel<V>({ k, enc, model });
  const w = wordsOf(k, label, help);
  const crowded = options.reduce((n, o) => n + o.label.length, 0) > SETTINGS_NAV.segmentedStackChars;
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} changed={m.changed} defaultLabel={defaultText(m.default, options)} onReset={() => m.reset()} stack={crowded && !inline}>
      <Segmented label={w.label} value={m.value} options={options.map((o) => ({ value: o.value, label: o.label, ...(o.hint ? { hint: o.hint } : {}), ...(disabled || !m.ready ? { disabled: true } : {}) }))}
        onValueChange={(v) => { if (disabled || !m.ready) return; (onChange ? onChange(v) : m.set(v)); }} />
    </SettingRow>
  );
}

export function SelectRow<V extends string>({ k, label, help, more, enc, model, disabled, options, onChange, width = 'w-56', testId }: ModelProps<V> & { options: readonly Choice<V>[]; onChange?(v: V): void; width?: string }) {
  const m = useModel<V>({ k, enc, model });
  const w = wordsOf(k, label, help);
  const current = options.find((o) => o.value === m.value);
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} changed={m.changed} defaultLabel={defaultText(m.default, options)} onReset={() => m.reset()}>
      <DropdownMenu label={w.label} align="end"
        entries={options.map((o) => ({ kind: 'item', id: o.value, label: o.label, checked: o.value === m.value, onSelect: () => { if (o.value !== m.value) (onChange ?? m.set)(o.value); } }))}
        trigger={(p) => (
          <Button {...p} {...(testId ? { 'data-testid': testId } : {})} variant="secondary" size="sm" disabled={disabled || !m.ready} aria-label={`${w.label}: ${current?.label ?? ''}`} className={cn('justify-between', width)}>
            <span className="min-w-0 truncate">{current?.label ?? String(m.value ?? '')}</span><ChevronDown />
          </Button>
        )} />
    </SettingRow>
  );
}

/** Commits on blur or Enter, Esc puts the saved value back. An invalid value says so in place of the help line and is not saved. */
export function TextRow({ k, label, help, more, enc, model, disabled, path = false, short = false, prefix, placeholder, validate, testId, saveLabel }: ModelProps<string> & { path?: boolean; /** A short figure (dollars): same field width as a NumberRow, right-aligned. */ short?: boolean; /** A unit shown in the field (a dollar sign). */ prefix?: string; placeholder?: string; validate?(v: string): string | null; /** A button that writes the draft. Without it, leaving the field or Enter writes it. */ saveLabel?: string }) {
  const m = useModel<string>({ k, enc, model });
  const w = wordsOf(k, label, help);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? String(m.value ?? '');
  const commit = () => {
    if (draft === null) return;
    const why = validate?.(draft) ?? null;
    if (why) { setError(why); return; }
    setError(null);
    if (draft !== String(m.value ?? '')) m.set(draft);
    setDraft(null);
  };
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} error={error} changed={m.changed} defaultLabel={defaultText(m.default)} onReset={() => { setDraft(null); setError(null); m.reset(); }}>
      <span className="relative inline-flex shrink-0 items-center">
        {prefix ? <span className="pointer-events-none absolute left-2.5 type-meta text-muted-foreground" aria-hidden>{prefix}</span> : null}
        <Input size="sm" aria-label={w.label} {...(testId ? { 'data-testid': testId } : {})} aria-invalid={error ? true : undefined} value={shown} placeholder={placeholder ?? String(m.default ?? '')} disabled={disabled || !m.ready}
          className={cn(short ? 'w-28 text-right tabular-nums' : path ? 'w-100' : 'w-70', prefix && 'pl-6')} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); setError(null); } }} />
      </span>
      {short ? <span className="w-14 shrink-0" aria-hidden /> : null}
      {saveLabel ? <Button size="sm" variant="secondary" onClick={commit}>{saveLabel}</Button> : null}
    </SettingRow>
  );
}

/** A whole number: right-aligned, tabular, with a unit word after it. Empty puts the default back. */
export function NumberRow({ k, label, help, more, enc, model, disabled, unit, min, max, placeholder, testId }: ModelProps<number | null> & { unit?: string; min?: number; max?: number; /** What an empty field means: the default, said as a number. */ placeholder?: string }) {
  const m = useModel<number | null>({ k, enc, model });
  const w = wordsOf(k, label, help);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? (m.value === null || m.value === undefined ? '' : String(m.value));
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim();
    if (t === '') { setError(null); setDraft(null); if (m.changed) m.reset({ quiet: true }); return; }
    const n = Number(t);
    if (!/^-?\d+$/.test(t) || (min !== undefined && n < min) || (max !== undefined && n > max)) { setError(`Enter a whole number${min !== undefined && max !== undefined ? ` from ${min} to ${max}` : ''}.`); return; }
    setError(null);
    if (n !== m.value) m.set(n);
    setDraft(null);
  };
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} error={error} changed={m.changed} defaultLabel={defaultText(m.default)} onReset={() => { setDraft(null); setError(null); m.reset(); }}>
      <Input size="sm" inputMode="numeric" aria-label={w.label} {...(testId ? { 'data-testid': testId } : {})} aria-invalid={error ? true : undefined} value={shown} placeholder={placeholder ?? (m.default === null || m.default === undefined ? '' : String(m.default))}
        disabled={disabled || !m.ready} className="w-28 text-right tabular-nums" onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); setError(null); } }} />
      <span className="w-14 shrink-0 whitespace-nowrap type-meta text-muted-foreground">{unit ?? ''}</span>
    </SettingRow>
  );
}

/** Keys, read only (rebinding is not built): Kbd chips beside the label. */
export function KeysRow({ k, label, help, keys }: { k?: string; label?: string; help?: string; keys: readonly string[] }) {
  const w = wordsOf(k, label, help);
  return (
    <SettingRow k={k} label={w.label} help={w.help}>
      <div role="group" aria-label={w.label} className="flex shrink-0 items-center gap-1">{keys.map((x) => <Kbd key={x} keys={x} />)}</div>
    </SettingRow>
  );
}

/** The label line stays; the items sit below at full row width (28 each, remove on hover or focus), then an input with Add. Empty says so in one line. */
export function ListRow({ k, label, help, more, items, onAdd, onRemove, placeholder, validate, hideWhenEmpty = false }: {
  k: string; label?: string; help?: string; more?: ReactNode; items: readonly string[]; onAdd(v: string): void; onRemove(v: string): void; placeholder?: string; validate?(v: string): string | null; hideWhenEmpty?: boolean;
}) {
  const w = wordsOf(k, label, help);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const t = draft.trim();
    if (!t) return;
    const why = validate?.(t) ?? null;
    if (why) { setError(why); return; }
    setError(null); onAdd(t); setDraft('');
  };
  if (hideWhenEmpty && items.length === 0) return null;
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more} error={error}
      below={(
        <div className="flex flex-col gap-1">
          {items.length === 0 ? <EmptyState compact icon={Inbox} title={C.emptyList} /> : (
            <ul className="flex flex-col">
              {items.map((it) => (
                <li data-reveal-group="" key={it} className="group/item flex h-7 items-center justify-between gap-2 type-ui">
                  <span className="min-w-0 truncate">{it}</span>
                  <IconButton data-reveal="" label={`Remove ${it}`} size="xs" variant="quiet" onClick={() => onRemove(it)} className=""><X aria-hidden /></IconButton>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2 pt-1">
            <Input size="sm" aria-label={`Add to ${w.label}`} value={draft} placeholder={placeholder ?? ''} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <Button size="sm" variant="secondary" onClick={add}>{C.add}</Button>
          </div>
        </div>
      )} />
  );
}

/**
 * Ticket 1680: one row that stands for a short list of settings. Closed at rest (Show), it opens the rows in place under it (Hide). A search result or a link
 * that names one of `keys` opens it. The rows inside keep their own home keys, defaults and resets.
 */
export function OpenListRow({ name, label, help, keys, children }: { name: string; label: string; help?: string; keys: readonly string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useOpenWhenRevealed(keys, setOpen);
  return (
    <>
      <ListToggleRow name={name} label={label} {...(help ? { help } : {})} open={open} controls={id} onToggle={() => setOpen(!open)} />
      {open ? <div id={id} data-open-list={name} className="flex flex-col border-t border-border">{children}</div> : null}
    </>
  );
}

/** Opens a list when a search result or a link names one of its keys. */
export function useOpenWhenRevealed(keys: readonly string[], setOpen: (open: boolean) => void): void {
  const wanted = useSettingReveal((s) => s.target?.key !== undefined && keys.includes(s.target.key));
  useEffect(() => { if (wanted) setOpen(true); }, [wanted, setOpen]);
}

/** The row of an `OpenListRow`: its name, one line, and the Show / Hide button. A page that draws the opened list somewhere else uses it alone. */
export function ListToggleRow({ name, label, help, open, controls, onToggle }: { name: string; label: string; help?: string; open: boolean; controls?: string; onToggle(): void }) {
  return (
    <SettingRow label={label} {...(help ? { help } : {})}>
      <Button size="sm" variant="secondary" data-list-toggle={name} aria-expanded={open} {...(controls ? { 'aria-controls': controls } : {})} onClick={onToggle}>{open ? C.listHide : C.listShow}</Button>
    </SettingRow>
  );
}

/** A button that changes or deletes stored data. Never one click: the dialog names exactly what goes. */
export function DangerRow({ k, label, help, more, action, title, body, confirm, run, disabled }: { k: string; label?: string; help?: string; more?: ReactNode; action: string; title: string; body: ReactNode; confirm: string; run(): void | Promise<void>; disabled?: boolean }) {
  const w = wordsOf(k, label, help);
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more}>
      <Button size="sm" variant="secondary" disabled={disabled} className="text-danger-text" onClick={() => setOpen(true)}>{action}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={title} severity="danger" initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4 type-ui">{body}</div>
        <DialogFooter>
          <Button ref={cancel} variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" data-testid="danger-confirm" onClick={() => { setOpen(false); void run(); }}>{confirm}</Button>
        </DialogFooter>
      </Dialog>
    </SettingRow>
  );
}

/** A button (Back up now, Detect all, Rebuild). While busy it shows a Loader in the icon slot and keeps its width. */
export function ActionRow({ k, label, help, more, action, onClick, busy = false, disabled }: { k: string; label?: string; help?: string; more?: ReactNode; action: string; onClick(): void; busy?: boolean; disabled?: boolean }) {
  const w = wordsOf(k, label, help);
  return (
    <SettingRow k={k} label={w.label} help={w.help} more={more}>
      <Button size="sm" variant="secondary" loading={busy} disabled={disabled} onClick={onClick}>{action}</Button>
    </SettingRow>
  );
}

/** ticket 2036: inside a card that opened in place, a block draws no card of its own. */
export const FlatSections = createContext(false);

/**
 * A titled block: a heading (the card title role: it leads the rows under it). Sections sit 32 apart. The rows sit on the dialog surface, flush with
 * the heading (no inner inset, no card fill). Each row's hairline is the divider. An optional menu at the heading's
 * right edge holds the section's resets. `name` is what a deep link and a search result scroll to. `bare` keeps a gap
 * for blocks that are already their own cards.
 */
export function Section({ name, title, mark, menu, menuKey, more, bare = false, heading = true, children }: { name: string; title?: string; /** ticket 1628: a mark beside the heading (the Beta tag). */ mark?: ReactNode; menu?: MenuEntry[]; /** The home key of the action in the menu (an action that has no row of its own), so search and the reachability test find it. */ menuKey?: string; more?: ReactNode; /** The children are cards or blocks already (an unconverted page's own component): no extra group around them. */ bare?: boolean; /** False when the only row already names the setting, so the page does not say it twice. */ heading?: boolean; children: ReactNode }) {
  const pageTitle = useContext(PageTitleContext);
  const label = title ?? name;
  const showHeading = heading && label !== pageTitle;
  const dense = useContext(DenseContext);
  const flat = useContext(FlatSections);
  return (
    <section data-settings-section={name} aria-label={label} className={cn('flex flex-col', dense ? 'gap-3' : 'gap-2')}>
      <div className={cn('flex items-center justify-between gap-2', dense ? 'h-6' : 'h-7', !showHeading && !menu?.length && 'hidden')}>
        {showHeading ? <span className="flex min-w-0 items-center gap-2"><h2 data-settings-section-title className="card-title">{label}</h2>{mark}</span> : <span />}
        {menu && menu.length > 0 ? (
          <DropdownMenu label={`${title ?? name} menu`} align="end" entries={menu}
            trigger={(p) => <IconButton {...p} {...(menuKey ? { 'data-setting-key': menuKey } : {})} label={`${title ?? name}: more`} size="sm" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
        ) : null}
      </div>
      {more ? <p className="type-meta text-muted-foreground">{typeof more === 'string' ? <InlineCode text={more} /> : more}</p> : null}
      {bare || flat ? <div className="flex flex-col gap-3">{children}</div> : <KitCard padded={false} data-settings-group className="flex flex-col overflow-hidden">{children}</KitCard>}
    </section>
  );
}

/** The Beta features section: a route that names it opens the page's Advanced fold. */
export const BETA_SECTION = 'Beta features';

interface More { open: boolean; setOpen(open: boolean): void; slot: HTMLElement | null; add(): () => void }
const MoreContext = createContext<More | null>(null);

/**
 * ticket 1928: one closed "More settings" row per page, after the last section, however many stored pages are drawn on it. Each stored page puts its own
 * rarely used sections into it with `AdvancedFold`; a search result or a link that names one opens it.
 */
export function MoreRow({ page, children }: { page: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const id = useId();
  const add = useCallback(() => { setCount((n) => n + 1); return () => setCount((n) => n - 1); }, []);
  const value = useMemo(() => ({ open, setOpen, slot, add }), [open, slot, add]);
  return (
    <MoreContext.Provider value={value}>
      {children}
      {count > 0 ? (
        <div data-advanced={page} className="flex flex-col gap-8">
          <FoldToggle open={open} controls={id} data-advanced-toggle={page} onToggle={() => setOpen(!open)} className="w-full text-left"><span>{C.moreSettings}</span></FoldToggle>
          {open ? <div id={id} ref={setSlot} data-advanced-rows className="flex flex-col gap-8" /> : null}
        </div>
      ) : null}
    </MoreContext.Provider>
  );
}

interface FoldProps { /** Sections behind the row that a link may name. */ sections?: readonly string[]; /** Rows behind it that a link may name although their home is not marked advanced. */ keys?: readonly string[]; children: ReactNode }

function FoldPart({ more, sections = [], keys = [], children }: FoldProps & { more: More }) {
  const page = useContext(PageContext);
  const wanted = useFoldWanted(page ?? '');
  const betaWanted = useSectionWanted(BETA_SECTION);
  const named = useSettingReveal((s) => (s.target?.section !== undefined && sections.includes(s.target.section)) || (s.target?.key !== undefined && keys.includes(s.target.key)));
  const { add, setOpen } = more;
  useEffect(() => add(), [add]);
  useEffect(() => { if (wanted || betaWanted || named) setOpen(true); }, [wanted, betaWanted, named, setOpen]);
  return more.open && more.slot ? createPortal(<>{children}</>, more.slot) : null;
}

/** A stored page's share of the page's "More settings" row. A page drawn on its own (no `MoreRow` above) gets one of its own. */
export function AdvancedFold(props: FoldProps) {
  const more = useContext(MoreContext);
  const page = useContext(PageContext);
  if (!more) return <MoreRow page={page ?? 'page'}><AdvancedFold {...props} /></MoreRow>;
  return <FoldPart more={more} {...props} />;
}

/** ticket 2036: the blocks of this page stand closer (16 card to heading, 12 heading to card). */
const DenseContext = createContext(false);

/** ticket 1259: 28 px between groups, so each titled card reads as its own block. */
export function Sections({ children, dense = false }: { children: ReactNode; dense?: boolean }) {
  return <DenseContext.Provider value={dense}><div className={cn('flex flex-col', dense ? 'gap-4' : 'gap-7')}>{children}</div></DenseContext.Provider>;
}
