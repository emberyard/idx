/**
 * IDX-935: finding things by name. ⌘K ranks every row on one scale (PALETTE_MATCH) and lists Settings pages and single settings beside
 * projects, chats and commands; Settings has its own search box over the same index (SETTINGS_SEARCH). Choosing a setting opens its page,
 * opens the Advanced fold it sits in, scrolls it into view and rings it for a moment.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

export const PALETTE_MATCH = {
  /**
   * Score tiers, best first: the whole label, the label's start, every typed word starting a word of the label, every typed word inside
   * the label, every typed word inside the hint or hidden text (a folder path, a setting's other names). Letters in order in the label
   * alone (an abbreviation) score below all of them. Tiers sit far enough apart that recency, running and habit boosts never cross one.
   */
  tier: { exact: 1000, prefix: 800, wordStarts: 600, inLabel: 400, inHint: 200, tieRange: 50 },
  /** Inside a tier: a match nearer the start, then a shorter label, ranks first. */
  positionWeight: 0.5,
  lengthWeight: 0.1,
  /** Letters-in-order matching starts at this many typed characters and needs this much score per character (scattered letters fail). */
  fuzzyMinChars: 3,
  fuzzyMinPerChar: 4,
  copy: {
    /** ⌘K draws chats under their project (the project's name is no longer repeated on every row). */
    chatsIn: (project: string) => `Chats in ${project}`,
    chatsNoProject: 'Chats with no project',
  },
} as const;

export const SETTINGS_SEARCH = {
  /** Rows listed under Settings in ⌘K and in the Settings search box. */
  paletteLimit: 8,
  boxLimit: 40,
  /** ticket 1165: a place (Activity, Projects) outranks a setting that only mentions its word ("usage"): more than two score tiers. */
  placeBoost: 500,
  /** How long a found setting stays ringed after it scrolls into view. */
  highlightMs: 2400,
  /** How long the page waits for a setting that loads late (host settings) before it gives up and leaves the page at its top. */
  findWithinMs: 2000,
  copy: {
    paletteGroup: 'Settings',
    boxPlaceholder: 'Search settings',
    boxLabel: 'Search settings',
    boxEmpty: (q: string) => `No setting matches “${q}”.`,
    boxEmptyHint: 'Try a shorter word.',
    /** The trail of a result: the page it is on, and the fold when it is folded away. */
    where: (page: string, fold: string | null) => (fold ? `${page} › ${fold}` : page),
    clear: 'Clear search',
    /** The palette when nothing matches: what was searched, and where. */
    paletteEmpty: (q: string) => `Nothing matches “${q}”.`,
    paletteEmptyHint: 'Searched projects, chats, commands, settings and messages.',
    /** Values said in words (a switch reads On / Off, as in the switch's own place). */
    on: 'On',
    off: 'Off',
  },
} as const;
