/**
 * IDX-519: several projects in one window. A window can lay up to `max` of its open projects out as tiles (a grid), each tile at
 * one density (Glance / Compact / Full). One tile is focused and owns the keyboard. Browser-safe, no node built-ins; one file
 * (not config.ts) so parallel work does not collide. Behind Labs `windows.project-tiles` (ships Off).
 */
export const TILES = {
  labId: 'windows.project-tiles',
  /** Most projects in one window's tile layout. */
  max: 6,
  /** A tile is never narrower than this many CSS px; the grid gets fewer columns instead. */
  minTileWidth: 420,
  /** A tile is never shorter than this many CSS px; rows scroll the board instead of squeezing a tile. */
  minTileHeight: 240,
  /** Board width assumed until the first measurement arrives. */
  fallbackWidth: 1280,
  /** Columns wanted for N tiles (index = N), before the width limit. */
  preferredCols: [1, 1, 2, 3, 2, 3, 3] as const,
  densities: ['glance', 'compact', 'full'] as const,
  defaultDensity: 'compact',
  /** Compact lists this many chats; Glance names only the one that matters most. */
  compactChats: 5,
  /** Local storage key prefix: one layout per window (`<prefix><windowId>`). */
  storagePrefix: 'idx.tiles.layout.',
  copy: {
    title: 'Project tiles',
    toggle: 'Show projects as tiles',
    toggleBack: 'Back to one project',
    needTwo: 'Open a second project to lay them out side by side.',
    empty: 'No projects in this window yet.',
    density: { glance: 'Glance', compact: 'Compact', full: 'Full' },
    densityLabel: (name: string, d: string) => `${d} density for ${name}`,
    densityHint: { glance: 'Name and state only', compact: 'Recent chats', full: 'The live chat' },
    remove: (name: string) => `Take ${name} off the tiles`,
    add: 'Add a project to the tiles',
    full: (max: number) => `Tiles hold ${max} projects; take one off first.`,
    reorder: (name: string) => `Move ${name}. Drag, or press ⌥← / ⌥→`,
    focusBar: 'Keyboard here',
    noChats: 'No chats yet',
    chatsCount: (n: number) => (n === 1 ? '1 chat' : `${n} chats`),
    fullNotFocused: 'Click this tile to open its live chat here.',
    boardLabel: 'Project tiles',
  },
} as const;

export type TileDensity = (typeof TILES.densities)[number];
