import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type LabelHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from './cx';
import { BareButton } from './Button';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// IDX-1164 (K4): the phone web's form controls: Input, Textarea, Select, SearchField, Field (a label over a control), Switch, Check, Segmented and Chip. All 44 pt
// tall (a textarea 88), 16 px text so iOS never zooms, one 2 px focus ring from `:focus-visible`. Their classes are the app's existing ones.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------

export const INPUT_VARIANTS = ['text'] as const;
export const INPUT_SIZES = { regular: 44 } as const;
export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="text" {...rest} className={cx('field', className)} data-kit="input" data-variant="text" data-size="regular" />;
}

export const SEARCH_FIELD_VARIANTS = ['search'] as const;
export const SEARCH_FIELD_SIZES = { regular: 44 } as const;
/** The search box of a list: the magnifier, the field, and a Clear text once something is typed. Never a button without a name. */
export function SearchField({ value, onChange, clearLabel, icon, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> & {
  value: string; onChange(v: string): void; clearLabel?: string; icon: ReactNode; 'aria-label': string;
}) {
  return (
    <div className={cx('search', className)} role="search" data-kit="search-field" data-variant="search" data-size="regular">
      {icon}
      <input type="search" {...rest} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && clearLabel ? <BareButton className="search-clear" data-testid="search-clear" aria-label={clearLabel} onClick={() => onChange('')}>{clearLabel}</BareButton> : null}
    </div>
  );
}
/** A search input that sits in the page's flow (the folder filter), without the Inbox's icon and clear text. */
export function SearchInput({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input {...rest} type="search" className={cx('field', className)} data-kit="search-field" data-variant="search" data-size="regular" />;
}

export const TEXTAREA_VARIANTS = ['plain', 'code'] as const;
export const TEXTAREA_SIZES = { regular: 88 } as const;
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** `code` is the monospace well (a command or a path the person types). */
  variant?: (typeof TEXTAREA_VARIANTS)[number] | undefined;
  /** The tall prompt box of New chat (`field-tall field-prompt`). */
  prompt?: boolean | undefined;
  /** The message box inside the composer, which has its own frame. */
  bare?: boolean | undefined;
}
export function Textarea({ variant = 'plain', prompt, bare, className, ...rest }: TextareaProps) {
  return <textarea {...rest} className={cx(!bare && 'field', variant === 'code' && 'field-code', prompt && 'field-tall field-prompt', className)} data-kit="textarea" data-variant={variant} data-size="regular" />;
}

export const SELECT_VARIANTS = ['default'] as const;
export const SELECT_SIZES = { regular: 44 } as const;
/** A native `<select>`: the phone's own picker opens. */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select-wrap">
      <select {...rest} className={cx('field select', className)} data-kit="select" data-variant="default" data-size="regular" />
      <svg className="select-chev" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
    </span>
  );
}

export const FIELD_VARIANTS = ['default'] as const;
/** A label above a control (`pick-row`): the label names the control for screen readers because it wraps it. */
export function Field({ label, children, className, ...rest }: { label: ReactNode; children: ReactNode } & Omit<LabelHTMLAttributes<HTMLLabelElement>, 'children'>) {
  return <label {...rest} className={cx('pick-row', className)} data-kit="field" data-variant="default"><span className="pick-label">{label}</span>{children}</label>;
}

export const SWITCH_VARIANTS = ['switch'] as const;
export const SWITCH_SIZES = { regular: 31 } as const;
/** A row with a switch: the whole row is the 44 pt target; the input is a real checkbox with `role="switch"`. */
export function Switch({ label, checked, disabled, onChange, 'data-testid': testId }: { label: ReactNode; checked: boolean; disabled?: boolean | undefined; onChange(v: boolean): void; 'data-testid'?: string }) {
  return (
    <label className="row toggle" data-kit="switch" data-variant="switch" data-size="regular">
      <span className="row-main"><span className="row-label">{label}</span></span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  );
}

export const CHECK_VARIANTS = ['checkbox'] as const;
export const CHECK_SIZES = { regular: 44 } as const;
/** A checkbox in a 44 pt row. */
export function Check({ label, checked, disabled, onChange, bare }: { label: ReactNode; checked: boolean; disabled?: boolean; onChange(v: boolean): void; /** Only the box, no row: a task item inside rendered Markdown, which is the answer's own text. */ bare?: boolean }) {
  const id = useId();
  if (bare) return <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-kit="check" data-variant="checkbox" data-size="regular" aria-label={typeof label === 'string' && label ? label : undefined} />;
  return (
    <label htmlFor={id} className="check-row" data-kit="check" data-variant="checkbox" data-size="regular">
      <input id={id} type="checkbox" className="check" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export const SEGMENTED_VARIANTS = ['text'] as const;
export const SEGMENTED_SIZES = { regular: 36 } as const;
/** A radio group of text segments (Appearance). Arrow keys move the choice and its focus, as the group role promises. */
export function Segmented<T extends string>({ value, options, onChange, label, testId }: { value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange(v: T): void; label: string; testId?: (id: T) => string }) {
  const keys = (id: T) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.id === id);
    const next = options[(at + step + options.length) % options.length]!;
    onChange(next.id);
    queueMicrotask(() => document.querySelector<HTMLButtonElement>(`[data-kit="segmented"] [data-seg="${next.id}"]`)?.focus());
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} data-kit="segmented" data-variant="text" data-size="regular">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className="seg" tabIndex={value === o.id ? 0 : -1} aria-pressed={value === o.id} data-seg={o.id}
          {...(testId ? { 'data-testid': testId(o.id) } : {})} onClick={() => onChange(o.id)} onKeyDown={keys(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

/** Chip: a pill you tap. `filter` toggles a choice (`aria-pressed`: the CLI and the mode in New chat), `value` fills something in (a template). */
export const CHIP_VARIANTS = ['filter', 'value', 'removable', 'status', 'risk'] as const;
export type ChipVariant = (typeof CHIP_VARIANTS)[number];
export const CHIP_SIZES = { md: 32 } as const;
export function Chip({ variant = 'value', big, danger, inline, className, type = 'button', ...rest }: { variant?: ChipVariant; big?: boolean | undefined; danger?: boolean | undefined; /** The quiet mode mark beside the message box: no pill. */ inline?: boolean | undefined } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...rest} className={cx(inline ? 'mode-inline' : cx('chip', big && 'chip-big', danger && 'chip-danger'), className)} data-kit="chip" data-variant={variant} data-size="md" />;
}
