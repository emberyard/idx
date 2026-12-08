import type { SettingsEntryId } from './config-settings-homes.js';

/**
 * The Settings list a person sees: 8 sections (IDX-1680). Stored pages keep their ids (saved ids, links and `SETTING_HOMES` use them); this catalogue
 * only names, orders and groups them. A section draws its own stored page first, then the `also` pages under it (one body each). Search words are not shown.
 * `diagnostics` is not in the list: it is a page of its own, opened from Help, the command palette and the places that link to it.
 */
export type LookId = 'agents' | 'safety' | 'chats' | 'notifications' | 'appearance' | 'tools' | 'phone' | 'data' | 'diagnostics';

/** Facts that left a developer page for a section that people read (IDX-1680). */
export type LookExtra = 'report' | 'macPermissions';

export interface SettingsLookItem {
  id: LookId;
  label: string;
  /** The stored page this row opens. */
  section: SettingsEntryId;
  /** More stored pages drawn under the same title. */
  also?: readonly SettingsEntryId[];
  /** The `also` pages that sit behind one row each, named after the page, closed until asked for (a click, a search result or a link that names the page opens it in place). */
  closedPages?: readonly SettingsEntryId[];
  /** Rows of the old "What it can do" page that have no control of their own (`CAPABILITIES` ids), drawn in one closed fold at the end. */
  notes?: readonly string[];
  /** Pieces that moved here from Diagnostics. */
  extras?: readonly LookExtra[];
  /** False: the page is not in the list (it opens from Help, ⌘K and links). */
  listed?: boolean;
  words: string;
  icon: string;
}

/** IDX-1439: the safety page's name in the list and in copy that points at it. */
export const TRUST_LABEL = 'Safety';

export const SETTINGS_LOOK = {
  copy: {
    danger: 'Dangerous',
    toolsList: 'Connected tools',
    toolsLoading: 'Loading connected tools',
    envHelp: "Added to this profile's Claude process and the tools it starts. Applies to chats started after you save.",
    envHelpGemini: "Added to this profile's Gemini CLI and the tools it starts. Applies to chats started after you save.",
    reportTitle: 'Report a problem',
    reportButton: 'Report an issue\u2026',
    versionsFold: 'Versions',
    errorsFold: 'Recent errors',
    reportHelp: 'Builds a report on this Mac. You see it before anything is saved; nothing is uploaded.',
    reportLoading: 'Loading\u2026',
    reportNotLoaded: 'Not loaded.',
    show: 'Show',
    hide: 'Hide',
    macPermissionsFold: 'Mac permissions',
    diagnosticsOpen: 'Diagnostics',
  },
  /** Rows that delete data, forget secrets, or let an agent act with money. */
  dangerKeys: ['mcpDangerous', 'action:removeAllData', 'action:resetSavedKeys', 'action:forgetCliMemory'] as const,
  /** Held groups that can spend money or cannot be undone. */
  dangerGroups: ['money', 'undo'] as const,
  items: [
    { id: 'agents', label: 'Agents', section: 'profiles', notes: ['deepseek'], words: 'accounts logins sign in claude gemini grok cursor kimi codex agents add agent on off', icon: 'UserRound' },
    // IDX-1439: the safety rows (how new chats start, approvals, Run without asking, held kinds, shell commands, always allowed) have their own section near the top.
    { id: 'safety', label: TRUST_LABEL, section: 'permissions', extras: ['macPermissions'], words: 'trust approvals approve allow deny ask safety permission permissions run without asking held modes shell commands always allowed away mac permissions', icon: 'ShieldCheck' },
    { id: 'chats', label: 'Chats', section: 'general', notes: ['try', 'schedule'], words: 'new chats links files restart terminals browser general voice dictation microphone speech usage limit carry on', icon: 'MessageSquare' },
    { id: 'notifications', label: 'Notifications', section: 'notifications', words: 'alerts sound banner email watch phone spend money budget usage cap dollars limits', icon: 'Bell' },
    { id: 'appearance', label: 'Appearance', section: 'appearance', also: ['shortcuts'], words: 'look theme colours colors dark light display size zoom font keyboard shortcuts', icon: 'Palette' },
    { id: 'tools', label: 'Tools and memory', section: 'connections', also: ['rules'], notes: ['workers', 'subagents'], words: 'connections tools jira integrations mcp toolbox memory instructions rules lessons context', icon: 'Plug' },
    { id: 'phone', label: 'Phone', section: 'phone', words: 'mobile iphone remote pair voice notes', icon: 'Smartphone' },
    { id: 'data', label: 'Data and about', section: 'data', also: ['about', 'labs'], closedPages: ['labs'], extras: ['report'], words: 'storage backups disk delete uninstall privacy archive version updates licence notices report problem labs experiments beta features', icon: 'HardDrive' },
    { id: 'diagnostics', label: 'Diagnostics', section: 'diagnostics', listed: false, words: 'health logs errors debug versions running supervisor approvals log', icon: 'Activity' },
  ] satisfies readonly SettingsLookItem[],
} as const;

/**
 * IDX-1441: the ONE table of stored Settings pages. Every stored page id (`SettingsEntryId`; routes, search, links and saved ids use them) names the
 * list row above that shows it. `part` is the page's own name where it is drawn inside another row (a fold or a block under that row's title).
 * There is no second list: page titles, search results, breadcrumbs, Labs links and the handover doc all read `SETTINGS_LOOK` through this table.
 */
export interface SettingsPageSpec { look: LookId; part?: string; words?: string }
export const SETTINGS_PAGES: Readonly<Record<SettingsEntryId, SettingsPageSpec>> = {
  general: { look: 'chats' },
  notifications: { look: 'notifications' },
  appearance: { look: 'appearance' },
  shortcuts: { look: 'appearance', part: 'Keyboard shortcuts', words: 'keys keyboard hotkeys keybindings shortcuts hints' },
  profiles: { look: 'agents' },
  connections: { look: 'tools' },
  phone: { look: 'phone' },
  rules: { look: 'tools', part: 'Memory and instructions', words: 'memory instructions rules lessons context working rules shared instructions' },
  permissions: { look: 'safety' },
  data: { look: 'data' },
  labs: { look: 'data', part: 'Labs', words: 'experiments beta features labs' },
  diagnostics: { look: 'diagnostics' },
  about: { look: 'data', part: 'About and updates', words: 'version updates licence notices about' },
};

const LOOK_LABELS: Readonly<Record<string, string>> = Object.fromEntries(SETTINGS_LOOK.items.map((item) => [item.id, item.label]));
/** The label of the list row a stored page opens on. */
export const lookLabelOf = (page: SettingsEntryId): string => LOOK_LABELS[SETTINGS_PAGES[page].look] ?? page;
/** A stored page's name: its own part name where it sits inside another row, else that row's label. */
export const settingsPageLabel = (page: SettingsEntryId): string => SETTINGS_PAGES[page].part ?? lookLabelOf(page);
/** How copy names a stored page: `Settings > <row>` or `Settings > <row> > <part>`. */
export const settingsPath = (page: SettingsEntryId): string => {
  const spec = SETTINGS_PAGES[page];
  return ['Settings', lookLabelOf(page), ...(spec.part ? [spec.part] : [])].join(' > ');
};
