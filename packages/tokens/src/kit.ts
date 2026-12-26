import { STATUS_RULE } from './statusColour.ts';
import type { ColorRole, radius, motion } from './tokens.ts';

/**
 * IDX-1164 (wave 3, lane K0): the component kit as DATA. One contract, three implementations: the desktop kit (`apps/renderer/src/ui`), the phone web
 * kit (`apps/phone/src/kit`) and the native kit (`apps/mobile/src/kit`) each export a manifest (`KIT_IMPL`: variants and sizes, built from the tables
 * the components themselves use) and a test asserts it equals `KIT` for that surface. A variant added on one side only fails CI.
 *
 * Values are today's: the state system is POLISH-SPEC R2/R4/R5/R7/R8/R12 (heights, radius, edges, states, motion, focus), the colour roles are the
 * meaning map (`meaning.ts`). Nothing here sets a token value; it only names which token a variant may paint in which state.
 * Sizes: desktop in CSS px, phone in pt. `roles[variant][state]` is the FILL role painted in that state, `ink[variant][state]` the text/glyph role on it
 * (a state with no entry keeps the previous one). `tokens` is every role the component may paint at all (the allowed-token column of the spec).
 */
export type KitSurface = 'desktop' | 'phone-web' | 'native';

export const KIT_STATES = ['rest', 'hover', 'pressed', 'focus', 'selected', 'disabled', 'loading', 'invalid', 'open', 'on', 'off', 'sorted', 'dismissible', 'ok', 'near', 'reached', 'unknown', 'neutral'] as const;
export type KitState = (typeof KIT_STATES)[number];

export type KitName =
  | 'Button' | 'IconButton' | 'Input' | 'SearchField' | 'Textarea' | 'Select' | 'Field' | 'Switch' | 'Check' | 'Segmented' | 'Tabs'
  | 'Row' | 'Card' | 'Notice' | 'Badge' | 'Chip' | 'Meter' | 'Table' | 'DropdownMenu' | 'Listbox' | 'Popover' | 'Dialog' | 'DialogFooter'
  | 'Sheet' | 'Toast' | 'Tooltip' | 'EmptyState' | 'Loader' | 'Skeleton' | 'Kbd' | 'Fold' | 'StatusGlyph' | 'Truncate' | 'VirtualList'
  | 'ResizeHandle' | 'StopConfirm' | 'TextLink' | 'Radio' | 'RadioGroup' | 'FoldToggle' | 'FoldHeader' | 'DateRange' | 'DateTime';

export interface KitSpec {
  variants: readonly string[];
  sizes: { desktop?: Readonly<Record<string, number>>; phone?: Readonly<Record<string, number>> };
  /** The states the component draws. Every one is checked in dark and light by the contract test. */
  states: readonly KitState[];
  /** Fill role per variant and state. */
  roles: Readonly<Record<string, Readonly<Partial<Record<KitState, ColorRole>>>>>;
  /** Text / glyph role per variant and state (contrast-checked against the fill). */
  ink: Readonly<Record<string, Readonly<Partial<Record<KitState, ColorRole>>>>>;
  /** Every colour role the component may paint (the token guard reads this when it checks a kit file). */
  tokens: readonly ColorRole[];
  radius: keyof typeof radius;
  motion: keyof typeof motion | null;
  /** ARIA role of the root, or null when the element's own semantics carry it. */
  role: string | null;
  minTarget: { desktop: number; phone: 44 };
  surfaces: readonly KitSurface[];
  /**
   * Props a caller may pass beyond `variant` and `size` that are part of the contract (a hook for a test or a screen reader name, an escape hatch to the root
   * element). The desktop kit exports the same list from the component (typed against its props, so a rename fails the build) and `kitContract.test.tsx`
   * renders each one and checks what it does.
   */
  props?: readonly string[];
}

const D: readonly KitSurface[] = ['desktop'];
const DPW: readonly KitSurface[] = ['desktop', 'phone-web'];
const ALL: readonly KitSurface[] = ['desktop', 'phone-web', 'native'];
const PHONE: readonly KitSurface[] = ['phone-web', 'native'];
const T = (n: number): { desktop: number; phone: 44 } => ({ desktop: n, phone: 44 });

const hoverStates = ['rest', 'hover', 'pressed', 'focus', 'selected', 'disabled'] as const satisfies readonly KitState[];
const overlay = ['overlay-hover', 'overlay-pressed', 'overlay-selected'] as const satisfies readonly ColorRole[];
const control: readonly ColorRole[] = ['popover', 'field-border', 'foreground', 'muted-foreground', 'subtle-foreground', ...overlay, 'focus'];

/** The five Button variants. Old names (`outline`, `ghost-muted`, `destructive`) are aliases for one release and are not part of the contract. */
const BUTTON_ROLES = {
  // One button system: primary is the ink fill (hover and pressed are the same fill at 92% and 84%); secondary and danger sit on the faint fill; no border; no blue fill.
  primary: { rest: 'primary', hover: 'primary', pressed: 'primary', selected: 'primary', disabled: 'overlay-selected' },
  secondary: { rest: 'overlay-hover', hover: 'overlay-pressed', pressed: 'overlay-selected', selected: 'overlay-selected', disabled: 'overlay-hover' },
  ghost: { hover: 'overlay-hover', pressed: 'overlay-pressed', selected: 'overlay-selected' },
  quiet: { hover: 'overlay-hover', pressed: 'overlay-pressed', selected: 'overlay-selected' },
  danger: { rest: 'overlay-hover', hover: 'overlay-pressed', pressed: 'overlay-selected', disabled: 'overlay-selected' },
} as const satisfies KitSpec['roles'];
const BUTTON_INK = {
  primary: { rest: 'primary-foreground', disabled: 'muted-foreground' },
  secondary: { rest: 'foreground', disabled: 'muted-foreground' },
  ghost: { rest: 'foreground', selected: 'foreground-strong' },
  quiet: { rest: 'muted-foreground', hover: 'foreground', selected: 'foreground-strong' },
  danger: { rest: 'danger-text', disabled: 'muted-foreground' },
} as const satisfies KitSpec['ink'];
const BUTTON_TOKENS: readonly ColorRole[] = ['input', 'primary', 'primary-foreground', 'primary-hover', 'primary-pressed', 'popover', 'field-border', 'foreground', 'foreground-strong', 'muted-foreground', ...overlay, 'danger-surface', 'danger-text', 'danger-solid', 'on-danger', 'subtle-foreground', 'focus'];

const FIELD_ROLES = { text: { rest: 'background', focus: 'background', disabled: 'background', invalid: 'background' }, search: { rest: 'background', focus: 'background', disabled: 'background' } } as const satisfies KitSpec['roles'];
const FIELD_INK = { text: { rest: 'foreground', disabled: 'subtle-foreground', invalid: 'danger-text' }, search: { rest: 'foreground', disabled: 'subtle-foreground' } } as const satisfies KitSpec['ink'];

const segRoles = (...v: string[]): KitSpec['roles'] => Object.fromEntries(v.map((n) => [n, { rest: 'background', hover: 'overlay-hover', pressed: 'overlay-pressed', selected: 'overlay-selected' }]));
const segInk = (...v: string[]): KitSpec['ink'] => Object.fromEntries(v.map((n) => [n, { rest: 'muted-foreground', hover: 'foreground', selected: 'foreground-strong' }]));
const SEG_TOKENS: readonly ColorRole[] = [...overlay, 'foreground', 'foreground-strong', 'muted-foreground', 'focus'];

const ROW_ROLES = Object.fromEntries(['list', 'setting', 'selectable', 'nav'].map((v) => [v, { rest: 'background', hover: 'overlay-hover', pressed: 'overlay-pressed', selected: 'overlay-selected' }])) as KitSpec['roles'];
const ROW_INK = Object.fromEntries(['list', 'setting', 'selectable', 'nav'].map((v) => [v, { rest: 'foreground', selected: 'foreground-strong' }])) as KitSpec['ink'];

const NOTICE_ROLES = { info: { rest: 'card' }, warning: { rest: 'card' }, error: { rest: 'danger-surface' }, action: { rest: 'card' } } as const satisfies KitSpec['roles'];
const NOTICE_INK = { info: { rest: 'foreground' }, warning: { rest: 'foreground' }, error: { rest: 'danger-text' }, action: { rest: 'foreground' } } as const satisfies KitSpec['ink'];

const BADGE_ROLES = { neutral: { rest: 'overlay-hover' }, ok: { rest: 'ok-surface' }, attn: { rest: 'attn-surface' }, danger: { rest: 'danger-surface' } } as const satisfies KitSpec['roles'];
const BADGE_INK = { neutral: { rest: 'muted-foreground' }, ok: { rest: 'ok-text' }, attn: { rest: 'attn-text' }, danger: { rest: 'danger-text' } } as const satisfies KitSpec['ink'];

const CHIP_VARIANTS = ['filter', 'value', 'removable', 'status', 'risk'] as const;
const CHIP_ROLES = Object.fromEntries(CHIP_VARIANTS.map((v) => [v, { rest: 'background', hover: 'overlay-hover', pressed: 'overlay-pressed', selected: 'overlay-selected' }])) as KitSpec['roles'];
const CHIP_INK = Object.fromEntries(CHIP_VARIANTS.map((v) => [v, { rest: 'muted-foreground', hover: 'foreground', selected: 'foreground-strong' }])) as KitSpec['ink'];

const MENU_ROLES = { menu: { rest: 'popover', hover: 'overlay-selected', selected: 'overlay-selected' }, sections: { rest: 'popover', hover: 'overlay-selected', selected: 'overlay-selected' } } as const satisfies KitSpec['roles'];
const MENU_INK = { menu: { rest: 'foreground', selected: 'foreground-strong' }, sections: { rest: 'foreground', selected: 'foreground-strong' } } as const satisfies KitSpec['ink'];

const PLAIN: KitSpec['roles'] = {};

const spec = (s: Omit<KitSpec, 'roles' | 'ink' | 'sizes' | 'role'> & Partial<Pick<KitSpec, 'roles' | 'ink' | 'sizes' | 'role'>>): KitSpec =>
  ({ roles: PLAIN, ink: PLAIN, sizes: {}, role: null, ...s });

export const KIT: Readonly<Record<KitName, KitSpec>> = {
  Button: spec({
    variants: ['primary', 'secondary', 'ghost', 'quiet', 'danger'], sizes: { desktop: { md: 32, sm: 28, xs: 28 }, phone: { regular: 44, big: 50 } },
    states: [...hoverStates, 'loading'], roles: BUTTON_ROLES, ink: BUTTON_INK, tokens: BUTTON_TOKENS, radius: 'md', motion: 'fast', role: 'button', minTarget: T(24), surfaces: ALL,
  }),
  IconButton: spec({
    variants: ['ghost', 'quiet', 'subtle', 'danger'], sizes: { desktop: { md: 32, sm: 28, xs: 28 }, phone: { regular: 44 } },
    states: [...hoverStates, 'loading'],
    roles: { ghost: BUTTON_ROLES.ghost, quiet: BUTTON_ROLES.quiet, subtle: { rest: 'overlay-hover', hover: 'overlay-pressed', pressed: 'overlay-pressed', selected: 'overlay-selected' }, danger: BUTTON_ROLES.danger },
    ink: { ghost: BUTTON_INK.ghost, quiet: BUTTON_INK.quiet, subtle: { rest: 'foreground', selected: 'foreground-strong' }, danger: BUTTON_INK.danger },
    tokens: BUTTON_TOKENS, radius: 'md', motion: 'fast', role: 'button', minTarget: T(24), surfaces: ALL,
  }),
  Input: spec({
    variants: ['text'], sizes: { desktop: { md: 32, sm: 28 }, phone: { regular: 44 } }, states: ['rest', 'hover', 'focus', 'disabled', 'invalid', 'loading'],
    roles: { text: FIELD_ROLES.text }, ink: { text: FIELD_INK.text }, tokens: ['field-border', 'foreground', 'subtle-foreground', 'danger-text', 'muted-foreground', 'focus'], radius: 'md', motion: null, role: 'textbox', minTarget: T(28), surfaces: ALL,
  }),
  SearchField: spec({
    variants: ['search'], sizes: { desktop: { md: 32, sm: 28 }, phone: { regular: 44 } }, states: ['rest', 'hover', 'focus', 'disabled', 'loading'],
    roles: { search: FIELD_ROLES.search }, ink: { search: FIELD_INK.search }, tokens: ['field-border', 'foreground', 'subtle-foreground', 'muted-foreground', 'focus'], radius: 'md', motion: null, role: 'searchbox', minTarget: T(28), surfaces: ALL,
  }),
  Textarea: spec({
    variants: ['plain', 'code'], sizes: { desktop: { md: 56 }, phone: { regular: 88 } }, states: ['rest', 'hover', 'focus', 'disabled', 'invalid'],
    roles: { plain: FIELD_ROLES.text, code: { rest: 'well', focus: 'well', disabled: 'well', invalid: 'well' } }, ink: { plain: FIELD_INK.text, code: { rest: 'well-foreground', disabled: 'well-muted', invalid: 'danger-text' } },
    tokens: ['field-border', 'foreground', 'subtle-foreground', 'danger-text', 'well', 'well-foreground', 'well-muted', 'well-border', 'focus'], radius: 'md', motion: null, role: 'textbox', minTarget: T(28), surfaces: ALL,
  }),
  Select: spec({ props: ['testId'],
    variants: ['default'], sizes: { desktop: { md: 32, sm: 28 }, phone: { regular: 44 } }, states: ['rest', 'hover', 'focus', 'disabled', 'invalid', 'open'],
    roles: { default: { rest: 'background', open: 'background', focus: 'background', disabled: 'background', invalid: 'background' } }, ink: { default: { rest: 'foreground', disabled: 'subtle-foreground', invalid: 'danger-text' } },
    tokens: ['field-border', 'foreground', 'subtle-foreground', 'danger-text', 'popover', 'muted-foreground', ...overlay, 'focus'], radius: 'md', motion: 'base', role: 'combobox', minTarget: T(28), surfaces: ALL,
  }),
  Field: spec({ variants: ['default'], states: ['rest', 'invalid'], tokens: ['muted-foreground', 'danger-text', 'foreground'], radius: 'md', motion: null, minTarget: T(24), surfaces: ALL,
    roles: { default: { rest: 'background' } }, ink: { default: { rest: 'muted-foreground', invalid: 'danger-text' } } }),
  Switch: spec({
    variants: ['switch'], sizes: { desktop: { sm: 28 }, phone: { regular: 31 } }, states: ['rest', 'hover', 'pressed', 'focus', 'disabled', 'on', 'off'],
    roles: { switch: { off: 'input', on: 'primary', hover: 'overlay-hover', pressed: 'overlay-pressed' } }, ink: { switch: { off: 'muted-foreground', on: 'primary-foreground' } },
    tokens: ['input', 'field-border', 'primary', 'primary-hover', 'primary-pressed', 'primary-foreground', 'muted-foreground', ...overlay, 'focus'], radius: 'full', motion: 'fast', role: 'switch', minTarget: T(24), surfaces: ALL,
  }),
  Check: spec({
    variants: ['checkbox'], sizes: { desktop: { xs: 28 }, phone: { regular: 44 } }, states: ['rest', 'hover', 'focus', 'disabled', 'on', 'off'],
    roles: { checkbox: { off: 'background', on: 'primary' } }, ink: { checkbox: { off: 'foreground', on: 'primary-foreground' } },
    tokens: ['field-border', 'primary', 'primary-foreground', 'foreground', 'focus'], radius: 'sm', motion: 'fast', role: 'checkbox', minTarget: T(24), surfaces: DPW,
  }),
  Radio: spec({
    variants: ['radio'], sizes: { desktop: { xs: 28 } }, states: ['rest', 'hover', 'pressed', 'focus', 'disabled', 'on', 'off'],
    roles: { radio: { off: 'background', on: 'primary', hover: 'overlay-hover', pressed: 'overlay-pressed' } }, ink: { radio: { off: 'foreground', on: 'primary-foreground' } },
    tokens: ['field-border', 'foreground', 'primary', 'primary-hover', 'primary-pressed', 'primary-foreground', ...overlay, 'focus'], radius: 'full', motion: 'fast', role: 'radio', minTarget: T(24), surfaces: D,
  }),
  RadioGroup: spec({ variants: ['vertical', 'horizontal'], states: ['rest'], tokens: ['foreground'], radius: 'md', motion: null, role: 'radiogroup', minTarget: T(24), surfaces: D }),
  FoldToggle: spec({ variants: ['default'], states: ['rest', 'hover', 'focus', 'open'], tokens: ['muted-foreground', 'foreground', 'focus'], radius: 'md', motion: 'fast', role: 'button', minTarget: T(28), surfaces: D }),
  FoldHeader: spec({ variants: ['default'], states: ['rest', 'hover', 'focus', 'open'], tokens: ['muted-foreground', 'foreground', 'focus'], radius: 'md', motion: 'fast', role: 'button', minTarget: T(28), surfaces: D }),
  Segmented: spec({ variants: ['text'], sizes: { desktop: { sm: 28, xs: 28 }, phone: { regular: 36 } }, states: hoverStates, roles: segRoles('text'), ink: segInk('text'), tokens: SEG_TOKENS, radius: 'md', motion: 'fast', role: 'radiogroup', minTarget: T(24), surfaces: ALL }),
  Tabs: spec({ props: ['testId', 'onClose'], variants: ['segmented', 'underline', 'pill'], sizes: { desktop: { xs: 28, sm: 28 }, phone: { regular: 49 } }, states: [...hoverStates], roles: segRoles('segmented', 'underline', 'pill'), ink: segInk('segmented', 'underline', 'pill'), tokens: SEG_TOKENS, radius: 'md', motion: 'fast', role: 'tablist', minTarget: T(28), surfaces: DPW }),
  Row: spec({ props: ['rootProps', 'rootRef', 'children', 'titleFull', 'titleData', 'trailingOverlay', 'oneBox', 'editor'],
    variants: ['list', 'setting', 'selectable', 'nav'], sizes: { desktop: { sm: 28, md: 32, lg: 40 }, phone: { md: 56, lg: 64 } }, states: [...hoverStates, 'loading'],
    roles: ROW_ROLES, ink: ROW_INK, tokens: [...overlay, 'foreground', 'foreground-strong', 'muted-foreground', 'focus'], radius: 'md', motion: 'fast', role: null, minTarget: T(28), surfaces: ALL,
  }),
  Card: spec({
    variants: ['plain', 'raised'], sizes: { desktop: { md: 16, sm: 12 }, phone: { md: 16 } }, states: ['rest'],
    roles: { plain: { rest: 'card' }, raised: { rest: 'popover' } }, ink: { plain: { rest: 'foreground' }, raised: { rest: 'foreground' } },
    tokens: ['card', 'popover', 'border', 'foreground', 'muted-foreground'], radius: 'lg', motion: null, minTarget: T(24), surfaces: ALL,
  }),
  Notice: spec({
    variants: ['info', 'warning', 'error', 'action'], sizes: { desktop: { md: 40 }, phone: { md: 44 } }, states: ['rest', 'dismissible'],
    roles: NOTICE_ROLES, ink: NOTICE_INK, tokens: ['card', 'border', 'foreground', 'muted-foreground', 'danger-surface', 'danger-text', 'attn', 'attn-text'], radius: 'lg', motion: 'base', role: 'status', minTarget: T(24), surfaces: ALL,
  }),
  Badge: spec({
    variants: ['neutral', 'ok', 'attn', 'danger'], sizes: { desktop: { md: 20 }, phone: { md: 22 } }, states: ['rest'], roles: BADGE_ROLES, ink: BADGE_INK,
    tokens: ['overlay-hover', 'muted-foreground', 'ok-surface', 'ok-text', 'attn-surface', 'attn-text', 'danger-surface', 'danger-text'], radius: 'sm', motion: null, minTarget: T(20), surfaces: ALL,
  }),
  Chip: spec({ props: ['ariaLabel', 'removeLabel'],
    variants: CHIP_VARIANTS, sizes: { desktop: { sm: 20, md: 28 }, phone: { md: 32 } }, states: hoverStates, roles: CHIP_ROLES, ink: CHIP_INK,
    tokens: [...overlay, 'field-border', 'muted-foreground', 'foreground', 'foreground-strong', 'focus'], radius: 'full', motion: 'fast', role: null, minTarget: T(24), surfaces: ALL,
  }),
  Meter: spec({ props: ['testId', 'tone', 'size'],
    variants: ['bar', 'ring', 'segmented'], sizes: { desktop: { bar: 4, ring: 16 }, phone: { bar: 6 } }, states: ['ok', 'near', 'reached', 'unknown', 'neutral'],
    roles: Object.fromEntries(['bar', 'ring', 'segmented'].map((v) => [v, { ok: 'foreground', near: 'attn', reached: 'danger', unknown: 'overlay-hover', neutral: 'foreground' }])) as KitSpec['roles'],
    ink: Object.fromEntries(['bar', 'ring', 'segmented'].map((v) => [v, { ok: 'muted-foreground', near: 'attn-text', reached: 'danger-text', unknown: 'muted-foreground', neutral: 'muted-foreground' }])) as KitSpec['ink'],
    tokens: ['foreground', 'attn', 'attn-text', 'danger', 'danger-text', 'overlay-hover', 'muted-foreground'], radius: 'full', motion: null, role: 'meter', minTarget: T(4), surfaces: ALL,
  }),
  Table: spec({
    variants: ['plain', 'sortable'], sizes: { desktop: { sm: 28, md: 32 } }, states: ['rest', 'hover', 'selected', 'sorted'],
    roles: { plain: { rest: 'background', hover: 'overlay-hover', selected: 'overlay-selected' }, sortable: { rest: 'background', hover: 'overlay-hover', selected: 'overlay-selected' } },
    ink: { plain: { rest: 'foreground' }, sortable: { rest: 'foreground', sorted: 'foreground-strong' } }, tokens: ['border', 'background', 'muted-foreground', 'foreground', 'foreground-strong', ...overlay, 'focus'], radius: 'md', motion: null, role: null, minTarget: T(28), surfaces: D,
  }),
  DropdownMenu: spec({ variants: ['menu', 'sections'], sizes: { desktop: { md: 28 } }, states: ['rest', 'hover', 'selected', 'disabled', 'open'], roles: MENU_ROLES, ink: MENU_INK, tokens: ['popover', 'overlay-selected', 'foreground', 'foreground-strong', 'muted-foreground'], radius: 'lg', motion: 'base', role: 'menu', minTarget: T(28), surfaces: D }),
  Listbox: spec({ variants: ['picker'], sizes: { desktop: { md: 32 } }, states: ['rest', 'hover', 'selected', 'disabled', 'open'], roles: { picker: MENU_ROLES.menu }, ink: { picker: MENU_INK.menu }, tokens: ['popover', 'overlay-selected', 'foreground', 'foreground-strong', 'muted-foreground'], radius: 'lg', motion: 'base', role: 'listbox', minTarget: T(32), surfaces: D }),
  Popover: spec({ variants: ['anchored'], states: ['open'], roles: { anchored: { open: 'popover' } }, ink: { anchored: { open: 'foreground' } }, tokens: ['popover', 'foreground', 'muted-foreground', 'border'], radius: 'lg', motion: 'base', role: 'dialog', minTarget: T(24), surfaces: D }),
  Dialog: spec({ variants: ['confirm', 'form', 'danger'], sizes: { desktop: { md: 480, wide: 720 } }, states: ['open'], roles: { confirm: { open: 'popover' }, form: { open: 'popover' }, danger: { open: 'popover' } }, ink: { confirm: { open: 'foreground' }, form: { open: 'foreground' }, danger: { open: 'foreground' } }, tokens: ['popover', 'foreground', 'muted-foreground', 'border', 'backdrop'], radius: 'xl', motion: 'base', role: 'dialog', minTarget: T(24), surfaces: D }),
  DialogFooter: spec({ variants: ['default'], states: ['rest'], tokens: ['border'], radius: 'md', motion: null, minTarget: T(24), surfaces: D }),
  Sheet: spec({ variants: ['action', 'confirm', 'review', 'tall'], sizes: { phone: { max: 90 } }, states: ['open'], roles: { action: { open: 'popover' }, confirm: { open: 'popover' }, review: { open: 'popover' }, tall: { open: 'popover' } }, ink: { action: { open: 'foreground' }, confirm: { open: 'foreground' }, review: { open: 'foreground' }, tall: { open: 'foreground' } }, tokens: ['popover', 'foreground', 'backdrop'], radius: 'xl', motion: 'slow', role: 'dialog', minTarget: T(24), surfaces: PHONE }),
  Toast: spec({ variants: ['info', 'undo', 'error'], states: ['rest'], roles: { info: { rest: 'card' }, undo: { rest: 'card' }, error: { rest: 'card' } }, ink: { info: { rest: 'foreground' }, undo: { rest: 'foreground' }, error: { rest: 'foreground' } }, tokens: ['card', 'foreground', 'danger-text'], radius: 'lg', motion: 'base', role: 'status', minTarget: T(24), surfaces: ALL }),
  Tooltip: spec({ variants: ['label', 'label-key'], states: ['open'], roles: { label: { open: 'popover' }, 'label-key': { open: 'popover' } }, ink: { label: { open: 'foreground' }, 'label-key': { open: 'foreground' } }, tokens: ['popover', 'foreground', 'muted-foreground'], radius: 'md', motion: 'fast', role: 'tooltip', minTarget: T(24), surfaces: D }),
  EmptyState: spec({ variants: ['page', 'compact'], states: ['rest'], roles: { page: { rest: 'background' }, compact: { rest: 'background' } }, ink: { page: { rest: 'muted-foreground' }, compact: { rest: 'muted-foreground' } }, tokens: ['muted-foreground', 'foreground', 'overlay-hover'], radius: 'full', motion: null, role: 'status', minTarget: T(24), surfaces: ALL }),
  Loader: spec({ variants: ['spinner'], sizes: { desktop: { sm: 12, md: 16 }, phone: { md: 16 } }, states: ['rest'], roles: { spinner: { rest: 'background' } }, ink: { spinner: { rest: 'muted-foreground' } }, tokens: ['muted-foreground'], radius: 'full', motion: 'base', role: 'status', minTarget: T(12), surfaces: ALL }),
  Skeleton: spec({ variants: ['block', 'rows'], states: ['rest'], tokens: ['overlay-hover', 'muted'], radius: 'md', motion: 'base', role: null, minTarget: T(12), surfaces: ALL }),
  Kbd: spec({ variants: ['default', 'on-primary', 'on-inverse'], sizes: { desktop: { md: 20, sm: 16 } }, states: ['rest'], roles: { default: { rest: 'muted' } }, ink: { default: { rest: 'muted-foreground' } }, tokens: ['muted', 'muted-foreground', 'primary-foreground'], radius: 'sm', motion: null, minTarget: T(16), surfaces: D }),
  Fold: spec({ variants: ['default'], states: ['rest', 'hover', 'focus', 'open'], tokens: [...overlay, 'muted-foreground', 'foreground', 'focus'], radius: 'md', motion: 'fast', minTarget: T(28), surfaces: D }),
  StatusGlyph: spec({ variants: ['attn', 'danger', 'ok', 'neutral'], sizes: { desktop: { sm: 12, md: 16 } }, states: ['rest'], tokens: ['attn', 'danger', 'ok', 'muted-foreground'], radius: 'full', motion: null, minTarget: T(12), surfaces: D }),
  TextLink: spec({ variants: ['inline'], states: ['rest', 'hover', 'focus', 'disabled'], tokens: ['muted-foreground', 'foreground', 'focus'], radius: 'sm', motion: 'fast', role: 'button', minTarget: T(16), surfaces: D }),
  Truncate: spec({ variants: ['one-line', 'multi-line'], states: ['rest'], tokens: ['foreground'], radius: 'sm', motion: null, minTarget: T(24), surfaces: D }),
  VirtualList: spec({ variants: ['list'], states: ['rest'], tokens: ['foreground'], radius: 'sm', motion: null, role: 'list', minTarget: T(28), surfaces: D }),
  ResizeHandle: spec({ variants: ['horizontal', 'vertical'], states: ['rest', 'hover', 'pressed', 'focus'], tokens: [...overlay, 'focus', 'border'], radius: 'sm', motion: 'fast', role: 'separator', minTarget: T(8), surfaces: D }),
  StopConfirm: spec({ variants: ['confirm', 'destructive'], states: ['rest', 'focus'], tokens: ['foreground', 'danger-solid', 'on-danger', 'focus'], radius: 'md', motion: null, role: 'alertdialog', minTarget: T(24), surfaces: D }),
  DateRange: spec({ variants: ['range'], states: ['rest', 'open'], roles: { range: { rest: 'background', open: 'popover' } }, ink: { range: { rest: 'muted-foreground', open: 'foreground' } }, tokens: ['background', 'popover', 'foreground', 'foreground-strong', 'muted-foreground', 'subtle-foreground', 'field-border', ...overlay, 'focus'], radius: 'md', motion: 'base', role: 'button', minTarget: T(28), surfaces: D }),
  DateTime: spec({
    variants: ['datetime', 'date'], sizes: { desktop: { md: 32, sm: 28 } },
    states: ['rest', 'hover', 'focus', 'disabled', 'invalid', 'open'],
    roles: {
      datetime: { rest: 'background', hover: 'background', focus: 'background', disabled: 'background', invalid: 'background', open: 'popover' },
      date: { rest: 'background', hover: 'background', focus: 'background', disabled: 'background', invalid: 'background', open: 'popover' },
    },
    ink: {
      datetime: { rest: 'foreground', disabled: 'subtle-foreground', invalid: 'danger-text', open: 'foreground' },
      date: { rest: 'foreground', disabled: 'subtle-foreground', invalid: 'danger-text', open: 'foreground' },
    },
    tokens: ['background', 'popover', 'foreground', 'foreground-strong', 'muted-foreground', 'subtle-foreground', 'danger-text', 'field-border', ...overlay, 'focus', 'border'],
    radius: 'md', motion: 'base', role: 'combobox', minTarget: T(28), surfaces: D,
  }),
};

export const KIT_NAMES = Object.keys(KIT) as readonly KitName[];
/** The kit components a surface implements, in `KIT` order. */
export const kitFor = (surface: KitSurface): readonly KitName[] => KIT_NAMES.filter((n) => KIT[n].surfaces.includes(surface));

/** What a surface exports from its kit index: the variant and size tables the components themselves use. */
export type KitImplEntry = { variants: readonly string[]; sizes: Readonly<Record<string, number>> };
export type KitImpl = Partial<Record<KitName, KitImplEntry>>;
/** Variants only the Mac draws. The web phone's Tabs is its bottom bar, which has no pill. */
const DESKTOP_ONLY_VARIANTS: Partial<Record<KitName, readonly string[]>> = { Tabs: ['pill'] };

/** The expected manifest of a surface, read from `KIT` (desktop CSS px or phone pt). */
export function expectedImpl(surface: KitSurface): KitImpl {
  const out: Record<string, KitImplEntry> = {};
  for (const n of kitFor(surface)) {
    const s = KIT[n];
    out[n] = { variants: surface === 'desktop' ? s.variants : s.variants.filter((v) => !DESKTOP_ONLY_VARIANTS[n]?.includes(v)), sizes: surface === 'desktop' ? (s.sizes.desktop ?? {}) : (s.sizes.phone ?? {}) };
  }
  return out;
}

/**
 * The shared widgets: their slot order, tone mapping and thresholds live once, here; their words live once in `PHONE_WORDS`
 * (`packages/protocol/src/config-phone-words.ts`); each surface draws them. A test (`U/kitContract.test.tsx`) keeps the thresholds equal to the protocol's.
 */
export const WIDGETS = {
  /** Risk chip: icon + word. Intensity follows `RISK_RULE` (low ink, medium amber text, high red text). The card stays plain. */
  riskChip: {
    levels: ['safe', 'caution', 'serious', 'question', 'plan', 'unrated'],
    tone: { safe: 'quiet', caution: 'attn', serious: 'danger', question: 'quiet', plan: 'quiet', unrated: 'quiet' },
    fill: { quiet: 'overlay-hover', attn: 'attn-surface', danger: 'danger-surface' },
    ink: { quiet: 'muted-foreground', attn: 'attn-text', danger: 'danger-text' },
    slots: ['icon', 'word'],
  },
  /** Status chip: the states in the order a list reads them (`ATTENTION_STATE` words). */
  statusChip: {
    states: ['needs_you', 'running', 'failed', 'done', 'snoozed', 'new_reply'],
    tone: { needs_you: STATUS_RULE.waiting.hue, running: STATUS_RULE.running.hue, failed: STATUS_RULE.failed.hue, done: STATUS_RULE.done.hue, snoozed: STATUS_RULE.stopped.hue, new_reply: STATUS_RULE.stopped.hue },
    /** Working carries a live glyph (no hue); every state has a shape and a word. */
    glyph: { needs_you: STATUS_RULE.waiting.icon, running: STATUS_RULE.running.icon, failed: STATUS_RULE.failed.icon, done: STATUS_RULE.done.icon, snoozed: 'clock', new_reply: 'dot' },
    fill: { attn: 'attn-surface', danger: 'danger-surface', ok: 'ok-surface', neutral: 'overlay-hover' },
    ink: { attn: 'attn-text', danger: 'danger-text', ok: 'ok-text', neutral: 'muted-foreground' },
  },
  /**
   * Approval card slots, left to right. Deny is leftmost; Allow, Review or Hold to allow is rightmost; Later exists only in the Inbox. Hold times are NOT
   * here (values unchanged): `SERIOUS_APPROVAL.holdMs` on the desktop, `PHONE_WEB.holdMs` and `MOTION.hold` on the phones.
   */
  approvalCard: { order: ['deny', 'allow'], rightmost: ['allow', 'review', 'hold'], laterOnlyIn: 'inbox' },
  /**
   * IDX-1185 PH-64: list status marks. One shape per meaning, still (no spin).
   * Web draws the Lucide name; native draws the SF Symbol. 12 pt.
   * Keys equal `STATUS_GLYPH_KEYS`.
   */
  statusGlyph: {
    keys: ['waiting', 'failed', 'working', 'stopped'],
    waiting: { shape: 'triangle', lucide: 'triangle', sfSymbol: 'triangle.fill', tone: STATUS_RULE.waiting.hue, sizePt: 12, motion: 'still' },
    failed: { shape: STATUS_RULE.failed.icon, lucide: STATUS_RULE.failed.icon, sfSymbol: 'xmark', tone: STATUS_RULE.failed.hue, sizePt: 12, motion: 'still' },
    working: { shape: 'ring', lucide: 'circle', sfSymbol: 'circle', tone: STATUS_RULE.running.hue, sizePt: 12, motion: 'still' },
    /** Stopped and paused are ink. Never the failed cross. */
    stopped: { shape: 'ring', lucide: 'circle', sfSymbol: 'circle', tone: STATUS_RULE.stopped.hue, sizePt: 12, motion: 'still' },
  },
  /** Usage meter: `ACCOUNTS.usage.warnAtPercent` (protocol) is the near threshold; 100 is reached; a missing value is `unknown` ("Not reported by <CLI>"), never 0. */
  usageMeter: { nearAt: 80, reachedAt: 100, unknown: 'unknown' },
  /** Mac card (phones only): its states and the one action each offers. */
  macCard: { states: ['on', 'off', 'wait'], action: { off: 'retry', unpaired: 'pair-again' } },
} as const;
