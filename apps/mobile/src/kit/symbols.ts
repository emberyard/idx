/**
 * IDX-1185 PH-26: one SF Symbol per drawn icon. Weight regular, tinted by the caller.
 * `pulse` is the activity mark (three bars had no named slot in the review's list).
 */
export const SF_SYMBOL = {
  inbox: 'tray',
  folder: 'folder',
  search: 'magnifyingglass',
  /** IDX-2057: a model that is not, or is, a favourite. */
  star: 'star',
  'star-on': 'star.fill',
  pulse: 'waveform.path.ecg',
  plus: 'plus',
  /** New chat (the floating button on the Inbox). */
  compose: 'square.and.pencil',
  /** The paired Mac (Settings). */
  desktop: 'desktopcomputer',
  offline: 'wifi.slash',
  gear: 'gearshape',
  'arrow-up': 'arrow.up',
  stop: 'stop.fill',
  close: 'xmark',
  /** Failed result. Same SF Symbol as close; the status table names this shape `x`. */
  x: 'xmark',
  /** IDX-1247: record a voice note. */
  mic: 'mic',
  /** Risk words on a request card, the desktop's shapes: low shield, medium triangle, high octagon. */
  shield: 'shield',
  warn: 'exclamationmark.triangle',
  octagon: 'exclamationmark.octagon',
  /** A chat that failed (the state glyph beside the red word). */
  failed: 'exclamationmark.circle.fill',
  /** A chat on an account near its limit. */
  gauge: 'gauge.with.dots.needle.67percent',
  /** A question or a plan waits on you. */
  question: 'questionmark.circle',
  plan: 'list.bullet.clipboard',
  /** Settings rows and menu rows. */
  theme: 'circle.lefthalf.filled',
  bell: 'bell',
  /** IDX-1113: the list's menu button (the drawing's three lines). */
  menu: 'line.3.horizontal',
  /** IDX-1113: attach a picture. */
  photo: 'photo.on.rectangle',
  camera: 'camera',
  chart: 'chart.bar',
  info: 'info.circle',
  link: 'link',
  unlink: 'minus.circle',
  qr: 'qrcode.viewfinder',
  keyboard: 'keyboard',
  later: 'clock',
  /** Ticket 1947: Skip passes a waiting chat over; the clock is Later's. */
  skip: 'forward.end',
  archive: 'archivebox',
  /** IDX-1592: the chat menu's Pin and Rename. */
  pin: 'pin',
  rename: 'pencil',
  open: 'arrow.up.forward',
  /** Ticket 2038: a code block opened whole. */
  full: 'arrow.up.left.and.arrow.down.right',
  copy: 'doc.on.doc',
  share: 'square.and.arrow.up',
  check: 'checkmark',
  model: 'cpu',
  /** Ticket 2041: the account a new chat runs on. */
  user: 'person',
  mode: 'hand.raised',
  /** Phone v2: the ⋯ menu, the list filter, attach, the jump-to-latest arrow, Usage, Projects. */
  more: 'ellipsis',
  filter: 'line.3.horizontal.decrease',
  attach: 'plus',
  'arrow-down': 'arrow.down',
  usage: 'chart.bar',
  projects: 'square.stack',
  /** The Chats tab. */
  chats: 'bubble.left.and.bubble.right',
} as const;

export type IconName = keyof typeof SF_SYMBOL;

export const CHEVRON_SYMBOL = {
  left: 'chevron.left',
  right: 'chevron.right',
  up: 'chevron.up',
  down: 'chevron.down',
} as const;
