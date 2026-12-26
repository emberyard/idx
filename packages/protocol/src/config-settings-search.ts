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
} as const;

/**
 * IDX-1538: how ⌘K is laid out. An empty box shows a short start (what needs you, recent chats, projects, the top commands), not every row;
 * typing searches everything. Rows are grouped by kind (one Chats group: each row names its project in a column), and a row of kind filters sits
 * under the box (Tab / Shift+Tab move through them). A capped group ends in a "Show N more" row, which switches to that kind's filter.
 */
export type PaletteKind = 'all' | 'chats' | 'projects' | 'commands' | 'elsewhere';
export const PALETTE_VIEW = {
  kinds: ['all', 'chats', 'projects', 'commands', 'elsewhere'] as readonly PaletteKind[],
  /** Rows per group with an empty box (All). The first set is the usual one; a window too short to show `commandsInView` commands under it takes the next (ticket 2048). */
  emptyCaps: [{ Chats: 4, Projects: 3, Commands: 4 }, { Chats: 3, Projects: 2, Commands: 4 }, { Chats: 2, Projects: 1, Commands: 4 }, { Chats: 1, Projects: 1, Commands: 4 }],
  commandsInView: 2,
  /** Rows per group while typing (All). A kind filter lifts the cap. */
  /** ticket 2043: where the box stands beside a docked sidebar: the reading column's left edge, never closer than `edgePx` to the window's edges. */
  frame: { columnPx: 720, widthPx: 760, edgePx: 24, sheetGutterPx: 8 },
  typedCaps: { Chats: 8, Projects: 5, Commands: 6, Settings: 4, Messages: 5, 'Past chats': 4, Archive: 4, 'From terminal': 4 },
  copy: {
    filters: 'Show',
    kinds: { all: 'All', chats: 'Chats', projects: 'Projects', commands: 'Commands', elsewhere: 'Outside' } as Readonly<Record<PaletteKind, string>>,
    /** The tooltip of a filter: how to reach it from the box. */
    kindKeys: 'Tab moves to the next filter',
    /** The heading of the chats an empty box shows. */
    recentChats: 'Recent chats',
    more: (n: number) => `Show ${n.toLocaleString('en-US')} more`,
    /** ticket 1941: the last row of a typed search: the same words, in All chats. */
    allResults: 'All results',
    /** ticket 2043: a typed search lists chats found by their name apart from chats found by what was said. */
    titles: 'Titles',
    inMessages: 'In messages',
    /** ticket 2043: a filter and how many rows are behind it ("Chats 21"). */
    counted: (kind: string, n: number) => `${kind} ${n.toLocaleString('en-US')}`,
    /** ticket 2043: the footer's words, each after its key. */
    footer: { move: 'Move', open: 'Open', beside: 'Beside', filter: 'Filter' },
    /** What a search with no hit names (ACTION_COPY.noMatch takes the plural noun). */
    noMatchNoun: { all: 'results', chats: 'chats', projects: 'projects', commands: 'commands or settings', elsewhere: 'chats started elsewhere' } as Readonly<Record<PaletteKind, string>>,
    /** A filter with nothing in it and nothing typed. */
    noneYet: (noun: string) => `No ${noun} yet.`,
    /** Under that line while a filter is on: the other kinds were not searched. */
    onlyKind: (kind: string) => `Searched only \u201c${kind}\u201d. Tab moves to the next filter.`,
    /** The quiet line beside the filters: the two prefixes the search understands. */
    prefixes: 'in:project  cli:grok',
    prefixesTip: 'Type in:<project> or cli:<agent> to narrow the search',
    /** The footer count, in the words of what is listed ("8 chats · 5 projects"). */
    count: (c: Readonly<Partial<Record<'chats' | 'messages' | 'projects' | 'commands' | 'settings' | 'elsewhere', number>>>): string => {
      const w = (n: number | undefined, one: string, many: string) => (n ? `${n.toLocaleString('en-US')} ${n === 1 ? one : many}` : '');
      const parts = [w(c.chats, 'chat', 'chats'), w(c.messages, 'message', 'messages'), w(c.projects, 'project', 'projects'), w(c.commands, 'command', 'commands'), w(c.settings, 'setting', 'settings'), w(c.elsewhere, 'chat started elsewhere', 'chats started elsewhere')].filter(Boolean);
      return parts.length > 0 ? parts.join(' · ') : 'Nothing listed';
    },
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
  /** How long it looks in the open part of the page first, before it opens "More settings" to look there too. */
  unfoldAfterMs: 400,
  copy: {
    paletteGroup: 'Settings',
    boxPlaceholder: 'Search settings',
    boxLabel: 'Search settings',
    boxEmpty: (q: string) => `No setting matches “${q}”`,
    boxEmptyHint: 'Try a shorter word.',
    /** The trail of a result: the page it is on, and the fold when it is folded away. */
    where: (page: string, fold: string | null) => (fold ? `${page} › ${fold}` : page),
    clear: 'Clear search',
    /** The palette when nothing matches (the line itself is ACTION_COPY.noMatch): where it searched. */
    paletteEmptyHint: 'Searched projects, chats, commands, settings and messages.',
    /** Values said in words (a switch reads On / Off, as in the switch's own place). */
    on: 'On',
    off: 'Off',
  },
} as const;
