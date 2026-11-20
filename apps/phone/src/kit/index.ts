import type { KitImpl } from '@idx/tokens';
import { BUTTON_SIZES, BUTTON_VARIANTS, ICON_BUTTON_SIZES, ICON_BUTTON_VARIANTS } from './Button';
import { CHECK_SIZES, CHECK_VARIANTS, CHIP_SIZES, CHIP_VARIANTS, FIELD_VARIANTS, INPUT_SIZES, INPUT_VARIANTS, SEARCH_FIELD_SIZES, SEARCH_FIELD_VARIANTS, SEGMENTED_SIZES, SEGMENTED_VARIANTS, SELECT_SIZES, SELECT_VARIANTS, SWITCH_SIZES, SWITCH_VARIANTS, TEXTAREA_SIZES, TEXTAREA_VARIANTS } from './Form';
import { EMPTY_STATE_VARIANTS, LOADER_SIZES, LOADER_VARIANTS, METER_SIZES, METER_VARIANTS, SHEET_SIZES, SHEET_VARIANTS, SKELETON_VARIANTS, TABS_SIZES, TABS_VARIANTS, TOAST_VARIANTS } from './Misc';
import { ROW_SIZES, ROW_VARIANTS } from './Row';
import { BADGE_SIZES, BADGE_VARIANTS, CARD_SIZES, CARD_VARIANTS, NOTICE_SIZES, NOTICE_VARIANTS } from './Surface';

export * from './Button';
export * from './Fold';
export * from './Form';
export * from './Misc';
export * from './Row';
export * from './Surface';

/**
 * ticket 1164 (wave 3 kit, lane K4): the phone web kit's manifest, built from the variant and size tables the components themselves use (never typed here).
 * `kitContract.test.tsx` compares it with `expectedImpl('phone-web')` from @idx/tokens; a variant added on one side only fails CI.
 * `kitGuard.test.ts` (next to this file) holds the count of hand-built controls and class-string components that still live outside this folder.
 */
const entry = (variants: readonly string[], sizes: Readonly<Record<string, number>> = {}) => ({ variants, sizes });
export const KIT_IMPL: KitImpl = {
  Button: entry(BUTTON_VARIANTS, BUTTON_SIZES),
  IconButton: entry(ICON_BUTTON_VARIANTS, ICON_BUTTON_SIZES),
  Input: entry(INPUT_VARIANTS, INPUT_SIZES),
  SearchField: entry(SEARCH_FIELD_VARIANTS, SEARCH_FIELD_SIZES),
  Textarea: entry(TEXTAREA_VARIANTS, TEXTAREA_SIZES),
  Select: entry(SELECT_VARIANTS, SELECT_SIZES),
  Field: entry(FIELD_VARIANTS),
  Switch: entry(SWITCH_VARIANTS, SWITCH_SIZES),
  Check: entry(CHECK_VARIANTS, CHECK_SIZES),
  Segmented: entry(SEGMENTED_VARIANTS, SEGMENTED_SIZES),
  Tabs: entry(TABS_VARIANTS, TABS_SIZES),
  Row: entry(ROW_VARIANTS, ROW_SIZES),
  Card: entry(CARD_VARIANTS, CARD_SIZES),
  Notice: entry(NOTICE_VARIANTS, NOTICE_SIZES),
  Badge: entry(BADGE_VARIANTS, BADGE_SIZES),
  Chip: entry(CHIP_VARIANTS, CHIP_SIZES),
  Meter: entry(METER_VARIANTS, METER_SIZES),
  Sheet: entry(SHEET_VARIANTS, SHEET_SIZES),
  Toast: entry(TOAST_VARIANTS),
  EmptyState: entry(EMPTY_STATE_VARIANTS),
  Loader: entry(LOADER_VARIANTS, LOADER_SIZES),
  Skeleton: entry(SKELETON_VARIANTS),
};
