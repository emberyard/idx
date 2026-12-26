import { TILE_LIMITS } from './config.js';

/**
 * IDX-519: several projects in one window. A window lays up to `TILE_LIMITS.max` of its open projects out as tiles.
 * Each tile is Glance, Compact or Full, remembered per project. One tile is focused. The arrangement is remembered per
 * display (id and size). Always on (the Labs id is finished, so there is no switch). Numbers live in `config.ts`.
 */
export const TILES = {
  ...TILE_LIMITS,
  /** Finished Labs id. Host and windows treat it as On. There is no Settings row. */
  labId: 'windows.project-tiles',
  densities: ['glance', 'compact', 'full'] as const,
  defaultDensity: 'compact' as const,
  /** Local storage key prefix: the last layout of a window (`<prefix><windowId>`), used when no display is known yet. */
  storagePrefix: 'idx.tiles.layout.',
  /** One arrangement per display: `<prefix><id>.<width>x<height>`. */
  displayPrefix: 'idx.tiles.display.',
  /** Density per project, shared by every display. */
  densityKey: 'idx.tiles.density',
  spans: ['1x1', '2x1', '1x2', '2x2'] as const,
  defaultSpan: '1x1' as const,
  /** Menu bar and command palette. The renderer runs the focused tile. */
  commands: {
    moveScreen: 'tiles-move-screen',
    swapNext: 'tiles-swap-next',
    maximise: 'tiles-maximise',
    restore: 'tiles-restore',
    wider: 'tiles-wider',
    narrower: 'tiles-narrower',
    taller: 'tiles-taller',
    shorter: 'tiles-shorter',
  },
  copy: {
    title: 'Project tiles',
    toggle: 'Show projects as tiles',
    toggleBack: 'Back to one project',
    needTwo: 'Open a second project to lay them out side by side.',
    empty: 'No projects in this window yet.',
    density: { glance: 'Glance', compact: 'Compact', full: 'Full' },
    /** ticket 1805: the one density switch above the tiles (it sets every tile). */
    densityAll: 'Density for all tiles',
    densityLabel: (name: string, d: string) => `${d} density for ${name}`,
    densityHint: { glance: 'Name, status and one line', compact: 'The last few lines, read only', full: 'The live chat' },
    remove: (name: string) => `Take ${name} off the tiles`,
    add: 'Add a project to the tiles',
    addProject: 'Add project',
    moreOffBoard: (n: number) => (n === 1 ? '1 more project' : `${n} more projects`),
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
    moveScreen: 'Move to the other screen',
    onlyOneScreen: 'This Mac has one screen',
    moveFailed: 'Could not move that project',
    maximise: 'Maximise',
    restore: 'Restore',
    swapNext: 'Swap with the next tile',
    wider: 'Make the tile wider',
    narrower: 'Make the tile narrower',
    taller: 'Make the tile taller',
    shorter: 'Make the tile shorter',
    tileMenu: (name: string) => `Tile actions for ${name}`,
    resizeEdge: (name: string, edge: 'right' | 'bottom') => `Resize ${name} from the ${edge}`,
    notInTiles: 'Show projects as tiles first',
    noTile: 'Focus a tile first',
  },
} as const;

export type TileDensity = (typeof TILES.densities)[number];
