import { type KitImpl, type KitName, size } from '@idx/tokens';
import { BADGE_SIZE_TOKENS, BADGE_VARIANTS } from './Badge';
import { BUTTON_SIZE_TOKENS, BUTTON_VARIANTS, ICON_BUTTON_VARIANTS } from './Button';
import { CARD_PADDING, CARD_VARIANTS } from './Card';
import { CHECK_SIZE_TOKENS, CHECK_VARIANTS } from './Check';
import { CHIP_PROPS, CHIP_SIZE_TOKENS, CHIP_VARIANTS } from './Chip';
import { DIALOG_SIZE_TOKENS, DIALOG_VARIANTS } from './Dialog';
import { DIALOG_FOOTER_VARIANTS } from './DialogFooter';
import { DROPDOWN_MENU_SIZE_TOKENS, DROPDOWN_MENU_VARIANTS } from './DropdownMenu';
import { EMPTY_STATE_VARIANTS } from './EmptyState';
import { FIELD_VARIANTS } from './Field';
import { FOLD_HEADER_VARIANTS, FOLD_TOGGLE_VARIANTS, FOLD_VARIANTS } from './Fold';
import { INPUT_SIZE_TOKENS, INPUT_VARIANTS } from './Input';
import { KBD_SIZE_TOKENS, KBD_VARIANTS } from './Kbd';
import { LISTBOX_SIZE_TOKENS, LISTBOX_VARIANTS } from './Listbox';
import { LOADER_SIZE_TOKENS, LOADER_VARIANTS } from './Loader';
import { METER_PROPS, METER_SIZE_TOKENS, METER_VARIANTS } from './Meter';
import { NOTICE_MIN_STEPS, NOTICE_VARIANTS } from './Notice';
import { POPOVER_VARIANTS } from './Popover';
import { RADIO_GROUP_VARIANTS, RADIO_SIZE_TOKENS, RADIO_VARIANTS } from './Radio';
import { RESIZE_HANDLE_VARIANTS } from './ResizeHandle';
import { ROW_PROPS, ROW_SIZE_TOKENS, ROW_VARIANTS } from './Row';
import { DATE_RANGE_VARIANTS } from './DateRange';
import { DATE_TIME_SIZE_TOKENS, DATE_TIME_VARIANTS } from './DateTime';
import { SEARCH_FIELD_SIZE_TOKENS, SEARCH_FIELD_VARIANTS } from './SearchField';
import { SEGMENTED_SIZE_TOKENS, SEGMENTED_VARIANTS } from './Segmented';
import { SELECT_PROPS, SELECT_SIZE_TOKENS, SELECT_VARIANTS } from './Select';
import { SKELETON_VARIANTS } from './Skeleton';
import { STATUS_GLYPH_SIZE_TOKENS, STATUS_GLYPH_VARIANTS } from './StatusGlyph';
import { STOP_CONFIRM_VARIANTS } from './StopConfirm';
import { SWITCH_SIZE_TOKENS, SWITCH_VARIANTS } from './Switch';
import { TABLE_SIZE_TOKENS, TABLE_VARIANTS } from './Table';
import { TABS_PROPS, TABS_SIZE_TOKENS, TABS_VARIANTS } from './Tabs';
import { TEXTAREA_MIN_STEPS, TEXTAREA_VARIANTS } from './Textarea';
import { TOAST_VARIANTS } from './Toast';
import { TOOLTIP_VARIANTS } from './Tooltip';
import { TEXT_LINK_VARIANTS } from './TextLink';
import { TRUNCATE_VARIANTS } from './Truncate';
import { VIRTUAL_LIST_VARIANTS } from './VirtualList';

/**
 * ticket 1164 (wave 3 kit): the desktop manifest. Every entry is built from the tables the components themselves use (their exported variant lists and the
 * size-token maps their classes are written from), never typed here: adding a variant to a component changes this object, and `kitContract.test.tsx` compares it
 * with `KIT` in `@idx/tokens`. A size entry is a token name (read from `size`) or a count of spacing steps of 4.
 */
type SizeRef = keyof typeof size | number;
const px = (r: SizeRef): number => (typeof r === 'number' ? Number.parseFloat(size.spacing) * r : Number.parseFloat(size[r]));
const px_ = (m: Readonly<Record<string, SizeRef>>): Record<string, number> => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, px(v)]));
const entry = (variants: readonly string[], sizes: Readonly<Record<string, SizeRef>> = {}) => ({ variants, sizes: px_(sizes) });

export const KIT_IMPL: KitImpl = {
  Button: entry(BUTTON_VARIANTS, BUTTON_SIZE_TOKENS),
  IconButton: entry(ICON_BUTTON_VARIANTS, BUTTON_SIZE_TOKENS),
  Input: entry(INPUT_VARIANTS, INPUT_SIZE_TOKENS),
  SearchField: entry(SEARCH_FIELD_VARIANTS, SEARCH_FIELD_SIZE_TOKENS),
  Textarea: entry(TEXTAREA_VARIANTS, { md: TEXTAREA_MIN_STEPS }),
  Select: entry(SELECT_VARIANTS, SELECT_SIZE_TOKENS),
  Field: entry(FIELD_VARIANTS),
  Switch: entry(SWITCH_VARIANTS, SWITCH_SIZE_TOKENS),
  Check: entry(CHECK_VARIANTS, CHECK_SIZE_TOKENS),
  Segmented: entry(SEGMENTED_VARIANTS, SEGMENTED_SIZE_TOKENS),
  Tabs: entry(TABS_VARIANTS, TABS_SIZE_TOKENS),
  Row: entry(ROW_VARIANTS, ROW_SIZE_TOKENS),
  Card: entry(CARD_VARIANTS, CARD_PADDING),
  Notice: entry(NOTICE_VARIANTS, { md: NOTICE_MIN_STEPS }),
  Badge: entry(BADGE_VARIANTS, BADGE_SIZE_TOKENS),
  Chip: entry(CHIP_VARIANTS, CHIP_SIZE_TOKENS),
  Meter: entry(METER_VARIANTS, METER_SIZE_TOKENS),
  Table: entry(TABLE_VARIANTS, TABLE_SIZE_TOKENS),
  DropdownMenu: entry(DROPDOWN_MENU_VARIANTS, DROPDOWN_MENU_SIZE_TOKENS),
  Listbox: entry(LISTBOX_VARIANTS, LISTBOX_SIZE_TOKENS),
  Popover: entry(POPOVER_VARIANTS),
  Dialog: entry(DIALOG_VARIANTS, DIALOG_SIZE_TOKENS),
  DialogFooter: entry(DIALOG_FOOTER_VARIANTS),
  Toast: entry(TOAST_VARIANTS),
  Tooltip: entry(TOOLTIP_VARIANTS),
  EmptyState: entry(EMPTY_STATE_VARIANTS),
  Loader: entry(LOADER_VARIANTS, LOADER_SIZE_TOKENS),
  Skeleton: entry(SKELETON_VARIANTS),
  Kbd: entry(KBD_VARIANTS, KBD_SIZE_TOKENS),
  Fold: entry(FOLD_VARIANTS),
  FoldToggle: entry(FOLD_TOGGLE_VARIANTS),
  FoldHeader: entry(FOLD_HEADER_VARIANTS),
  Radio: entry(RADIO_VARIANTS, RADIO_SIZE_TOKENS),
  RadioGroup: entry(RADIO_GROUP_VARIANTS),
  StatusGlyph: entry(STATUS_GLYPH_VARIANTS, STATUS_GLYPH_SIZE_TOKENS),
  TextLink: entry(TEXT_LINK_VARIANTS),
  Truncate: entry(TRUNCATE_VARIANTS),
  VirtualList: entry(VIRTUAL_LIST_VARIANTS),
  ResizeHandle: entry(RESIZE_HANDLE_VARIANTS),
  StopConfirm: entry(STOP_CONFIRM_VARIANTS),
  DateRange: entry(DATE_RANGE_VARIANTS),
  DateTime: entry(DATE_TIME_VARIANTS, DATE_TIME_SIZE_TOKENS),
};

/**
 * ticket 1164 (K6): the contract props of the desktop kit (`KIT[name].props`), read from the lists the components export (each typed against its own props). The contract
 * test compares this with `KIT` and renders every one, so a prop added to a component without a contract entry, or listed without doing anything, fails.
 */
export const KIT_PROPS: Partial<Record<KitName, readonly string[]>> = {
  Row: ROW_PROPS, Chip: CHIP_PROPS, Tabs: TABS_PROPS, Meter: METER_PROPS, Select: SELECT_PROPS,
};
