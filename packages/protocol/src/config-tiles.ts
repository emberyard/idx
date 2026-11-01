import { TILE_LIMITS } from './config.js';

/**
 * IDX-519: several projects in one window. A window lays up to `TILE_LIMITS.max` of its open projects out as tiles.
 * Each tile is Glance, Compact or Full, remembered per project. One tile is focused. The arrangement is remembered per
 * display (id and size). Always on (the old Labs row is retired). Numbers live in `config.ts`.
 */
export const TILES = {
  ...TILE_LIMITS,
  /** The retired Labs id. The feature no longer asks the switch; the row stays so old notes still resolve. */
  labId: 'windows.project-tiles',
  densities: ['glance', 'compact', 'full'] as const,
  defaultDensity: 'compact' as const,
  /** Local storage key prefix: the last layout of a window (`<prefix><windowId>`), used when no display is known yet. */
  storagePrefix: 'idx.tiles.layout.',
  /** One arrangement per display: `<prefix><id>.<width>x<height>`. */
  displayPrefix: 'idx.tiles.display.',
  /** Density per project, shared by every display. */
  densityKey: 'idx.tiles.density',
  copy: {
    title: 'Project tiles',
    toggle: 'Show projects as tiles',
    toggleBack: 'Back to one project',
    needTwo: 'Open a second project to lay them out side by side.',
    empty: 'No projects in this window yet.',
    density: { glance: 'Glance', compact: 'Compact', full: 'Full' },
    densityLabel: (name: string, d: string) => `${d} density for ${name}`,
    densityHint: { glance: 'Name, status and one line', compact: 'The last few lines, read only', full: 'The live chat' },
    remove: (name: string) => `Take ${name} off the tiles`,
    add: 'Add a project to the tiles',
    full: (max: number) => `Tiles hold ${max} projects; take one off first.`,
    reorder: (name: string) => `Move ${name}. Drag, or press ⌥← / ⌥→`,
    focusBar: 'Keyboard here',
    noChats: 'No chats yet',
    chatsCount: (n: number) => (n === 1 ? '1 chat' : `${n} chats`),
    fullNotFocused: 'This tile\'s live chat is paused until you focus it.',
    glanceEmpty: 'No activity yet',
    paused: 'Paused',
    status: { working: 'Working', error: 'Stopped', idle: 'Not running' },
    boardLabel: 'Project tiles',
  },
} as const;

export type TileDensity = (typeof TILES.densities)[number];
