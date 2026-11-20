/**
 * IDX-1185 PH-26: one SF Symbol per drawn icon. Weight regular, tinted by the caller.
 * `pulse` is the activity mark (three bars had no named slot in the review's list).
 */
export const SF_SYMBOL = {
  inbox: 'tray',
  folder: 'folder',
  search: 'magnifyingglass',
  pulse: 'waveform.path.ecg',
  plus: 'plus',
  /** New chat (the floating button on the Inbox). */
  compose: 'square.and.pencil',
  /** The paired Mac (Settings). */
  desktop: 'desktopcomputer',
  gear: 'gearshape',
  'arrow-up': 'arrow.up',
  stop: 'stop.fill',
  close: 'xmark',
  /** Failed result. Same SF Symbol as close; the status table names this shape `x`. */
  x: 'xmark',
  /** IDX-1247: record a voice note. */
  mic: 'mic',
  /** Phone v2: copy a command, chat details, the ⋯ menu, the list filter, a check, attach, the jump-to-latest arrow, Usage, Projects. */
  copy: 'doc.on.doc',
  info: 'info.circle',
  more: 'ellipsis',
  filter: 'line.3.horizontal.decrease',
  check: 'checkmark',
  attach: 'plus',
  'arrow-down': 'arrow.down',
  usage: 'chart.bar',
  projects: 'square.stack',
} as const;

export type IconName = keyof typeof SF_SYMBOL;

export const CHEVRON_SYMBOL = {
  left: 'chevron.left',
  right: 'chevron.right',
  up: 'chevron.up',
  down: 'chevron.down',
} as const;
