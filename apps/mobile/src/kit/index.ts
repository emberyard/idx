import type { KitImpl } from '@idx/tokens';
import { BUTTON_SIZES, BUTTON_VARIANTS, ICON_BUTTON_SIZES, ICON_BUTTON_VARIANTS } from './Button';
import { BADGE_SIZES, BADGE_VARIANTS, CHIP_SIZES, CHIP_VARIANTS } from './Chip';
import { FIELD_VARIANTS, INPUT_SIZES, INPUT_VARIANTS, SEARCH_SIZES, SEARCH_VARIANTS, SEGMENTED_SIZES, SEGMENTED_VARIANTS, SWITCH_SIZES, SWITCH_VARIANTS, TEXTAREA_SIZES, TEXTAREA_VARIANTS } from './Fields';
import { ROW_SIZES, ROW_VARIANTS } from './Row';
import { SHEET_SIZES, SHEET_VARIANTS } from './Sheet';
import { CARD_SIZES, CARD_VARIANTS, EMPTY_VARIANTS, LOADER_SIZES, LOADER_VARIANTS, METER_SIZES, METER_VARIANTS, NOTICE_SIZES, NOTICE_VARIANTS, SKELETON_VARIANTS, TOAST_VARIANTS } from './Surfaces';
import { TABS_SIZES, TABS_VARIANTS } from './Tabs';

export { T, Chevron, Icon, type IconName } from './base';
export { SF_SYMBOL } from './symbols';
export { ContextMenu, MenuArea, MenuRow, MenuSheet, type MenuItem } from './ContextMenu';
export { MenuButton, menuActions, runChoice, type MenuChoice, type MenuGroup } from './MenuButton';
export { SHEET_FORM } from './Sheet';
export { Button, IconButton, StopButton, buttonColors, type ButtonVariant, type ButtonSize } from './Button';
export { ActionRow, type RowAction } from './ActionRow';
export { Badge, Chip, badgeColors, type BadgeTone } from './Chip';
export { Field, Input, SearchField, Segmented, Switch as SwitchRow, Textarea } from './Fields';
export { CliMark, InfoRow, MetaPath, Row, markText, type RowProps, type RowVariant } from './Row';
export { Sheet, type SheetDetent } from './Sheet';
export { Card, EmptyState, Lift, Loader, Notice, Skeleton, Toast, TopLight } from './Surfaces';
export { LimitRow, Meter, limitTone, limitWords } from './LimitBar';
export { ENTER, EnterFade, PRESS, enterEasing, usePressFx } from './Motion';
export { Press, TextButton } from './Press';
export { Tabs, type TabItem } from './Tabs';
export { MacCard, RiskChip, StatusChip, type RiskLevel } from './widgets';
export { BarIcon, FLOATING_CLEARANCE, FloatingAction, GlassButton, Grouped, NavBar, Section } from './Layout';
export { JumpButton, RoundButton, ROUND_PT, type RoundTone } from './Chat';
export { Bubble, CodeWell, RiskLine, StepRow, StripeCard, WorkLine } from './Thread';

/**
 * ticket 1164 (wave 3 kit): the native kit's manifest, built from the variant and size tables the components themselves use. `test/kitContract.test.tsx`
 * compares it with `KIT` for the `native` surface (`expectedImpl('native')` in @idx/tokens). `Select` is the one contract name the phone has no use for
 * (a native picker is a Sheet of selectable Rows): `NOT_ON_NATIVE` lists it so the test can tell a gap from a drift.
 * `test/kitGuard.test.ts` holds the count of hand-built primitives and legacy theme aliases that still live outside this folder.
 */
export const NOT_ON_NATIVE: readonly string[] = ['Select'];
export const KIT_IMPL: KitImpl = {
  Button: { variants: BUTTON_VARIANTS, sizes: BUTTON_SIZES },
  IconButton: { variants: ICON_BUTTON_VARIANTS, sizes: ICON_BUTTON_SIZES },
  Input: { variants: INPUT_VARIANTS, sizes: INPUT_SIZES },
  SearchField: { variants: SEARCH_VARIANTS, sizes: SEARCH_SIZES },
  Textarea: { variants: TEXTAREA_VARIANTS, sizes: TEXTAREA_SIZES },
  Field: { variants: FIELD_VARIANTS, sizes: {} },
  Switch: { variants: SWITCH_VARIANTS, sizes: SWITCH_SIZES },
  Segmented: { variants: SEGMENTED_VARIANTS, sizes: SEGMENTED_SIZES },
  Tabs: { variants: TABS_VARIANTS, sizes: TABS_SIZES },
  Row: { variants: ROW_VARIANTS, sizes: ROW_SIZES },
  Card: { variants: CARD_VARIANTS, sizes: CARD_SIZES },
  Notice: { variants: NOTICE_VARIANTS, sizes: NOTICE_SIZES },
  Badge: { variants: BADGE_VARIANTS, sizes: BADGE_SIZES },
  Chip: { variants: CHIP_VARIANTS, sizes: CHIP_SIZES },
  Meter: { variants: METER_VARIANTS, sizes: METER_SIZES },
  Sheet: { variants: SHEET_VARIANTS, sizes: SHEET_SIZES },
  Toast: { variants: TOAST_VARIANTS, sizes: {} },
  EmptyState: { variants: EMPTY_VARIANTS, sizes: {} },
  Loader: { variants: LOADER_VARIANTS, sizes: LOADER_SIZES },
  Skeleton: { variants: SKELETON_VARIANTS, sizes: {} },
};
export { PictureViewer } from './Viewer';
