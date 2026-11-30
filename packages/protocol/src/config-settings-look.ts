import { CAPABILITIES_PAGE } from './config-default-on.js';
import type { SettingsEntryId } from './config-settings-homes.js';

/**
 * The Settings list a person sees. Stored pages keep their ids; this catalogue only names, orders and filters them.
 * Search words are not shown. Toolbox stays in the list on every flavour: the page holds the shared tools.
 */
export type LookId =
  | 'capabilities' | 'agents' | 'trust' | 'limits' | 'chats' | 'memory' | 'toolbox' | 'phone' | 'voice'
  | 'notifications' | 'appearance' | 'privacy' | 'labs' | 'updates';

export interface SettingsLookItem {
  id: LookId;
  label: string;
  /** The stored page this row opens. */
  section: SettingsEntryId;
  /** Section titles to keep on `section`. Absent means the whole page. */
  only?: readonly string[];
  /** Section titles to leave off `section`. */
  except?: readonly string[];
  /** More stored pages drawn under the same title. */
  also?: readonly SettingsEntryId[];
  /**
   * IDX-1327: the `also` pages sit behind one row each, named after the page, closed until asked for (a click, a search result or a link that
   * names the page opens it in place). For a long page few people need: Diagnostics made About and updates nine screens tall.
   */
  alsoClosed?: boolean;
  /** Hidden unless the app is the dev flavour. */
  devOnly?: boolean;
  words: string;
  icon: string;
}

/** IDX-1439: the safety page's name in the list and in copy that points at it. */
export const TRUST_LABEL = 'Trust and permissions';

const CHATS_SECTIONS = [
  'New chats', 'Chats', 'Links and files', 'This Mac', 'After a restart',
  'Terminals', 'Browser', 'Reply summary', 'Fine tuning', 'Sub-agent progress lines',
] as const;

export const SETTINGS_LOOK = {
  copy: {
    danger: 'Dangerous',
    toolsList: 'Connected tools',
    toolsLoading: 'Loading connected tools',
    envHelp: "Added to this profile's Claude process and the tools it starts. Applies to chats started after you save.",
    envHelpGemini: "Added to this profile's Gemini CLI and the tools it starts. Applies to chats started after you save.",
  },
  /** Rows that delete data, forget secrets, or let an agent act with money. */
  dangerKeys: ['mcpDangerous', 'action:removeAllData', 'action:resetSavedKeys', 'action:forgetCliMemory'] as const,
  /** Held groups that can spend money or cannot be undone. */
  dangerGroups: ['money', 'undo'] as const,
  items: [
    { id: 'capabilities', label: CAPABILITIES_PAGE.label, section: 'capabilities', words: 'features on off what it can do switches tools', icon: CAPABILITIES_PAGE.icon },
    { id: 'agents', label: 'Agents and accounts', section: 'profiles', words: 'accounts logins sign in claude gemini grok cursor kimi codex agents', icon: 'UserRound' },
    // IDX-1439: the safety rows (how new chats start, approvals, Run without asking, held kinds, shell commands, always allowed) have their own page near the top.
    { id: 'trust', label: TRUST_LABEL, section: 'permissions', words: 'trust approvals approve allow deny ask safety permission permissions run without asking held modes shell commands always allowed away', icon: 'ShieldCheck' },
    { id: 'limits', label: 'Limits', section: 'notifications', words: 'spend money budget usage cap alerts dollars limits', icon: 'Gauge' },
    { id: 'chats', label: 'Chats', section: 'general', only: CHATS_SECTIONS, words: 'new chats links files restart terminals browser general', icon: 'MessageSquare' },
    { id: 'memory', label: 'Memory and instructions', section: 'rules', words: 'memory instructions rules lessons context', icon: 'ListChecks' },
    { id: 'toolbox', label: 'Toolbox', section: 'connections', words: 'connections tools jira integrations mcp', icon: 'Plug' },
    { id: 'phone', label: 'Phone', section: 'phone', words: 'mobile iphone remote pair', icon: 'Smartphone' },
    { id: 'voice', label: 'Voice', section: 'general', only: ['Dictation'], words: 'dictation microphone speech talk voice', icon: 'Mic' },
    { id: 'notifications', label: 'Notifications', section: 'notifications', except: ['Spend alerts'], words: 'alerts sound banner email watch phone', icon: 'Bell' },
    { id: 'appearance', label: 'Appearance', section: 'appearance', also: ['shortcuts'], words: 'look theme colours colors dark light display size zoom font keyboard shortcuts', icon: 'Palette' },
    { id: 'privacy', label: 'Data and privacy', section: 'data', words: 'storage backups disk delete uninstall privacy archive', icon: 'HardDrive' },
    { id: 'labs', label: 'Labs', section: 'labs', words: 'experiments beta features', icon: 'FlaskConical' },
    { id: 'updates', label: 'About and updates', section: 'about', also: ['diagnostics'], alsoClosed: true, words: 'version updates licence notices diagnostics health logs', icon: 'Info' },
  ] satisfies readonly SettingsLookItem[],
} as const;

/**
 * IDX-1441: the ONE table of stored Settings pages. Every stored page id (`SettingsEntryId`; routes, search, links and saved ids use them) names the
 * list row above that shows it. `part` is the page's own name where it is drawn inside another row (a fold or a block under that row's title).
 * There is no second list: page titles, search results, breadcrumbs, Labs links and the handover doc all read `SETTINGS_LOOK` through this table.
 */
export interface SettingsPageSpec { look: LookId; part?: string; words?: string }
export const SETTINGS_PAGES: Readonly<Record<SettingsEntryId, SettingsPageSpec>> = {
  capabilities: { look: 'capabilities' },
  general: { look: 'chats' },
  notifications: { look: 'notifications' },
  appearance: { look: 'appearance' },
  shortcuts: { look: 'appearance', part: 'Keyboard shortcuts', words: 'keys keyboard hotkeys keybindings shortcuts hints' },
  profiles: { look: 'agents' },
  connections: { look: 'toolbox' },
  phone: { look: 'phone' },
  rules: { look: 'memory' },
  permissions: { look: 'trust' },
  data: { look: 'privacy' },
  labs: { look: 'labs' },
  diagnostics: { look: 'updates', part: 'Diagnostics', words: 'health logs errors debug versions' },
  about: { look: 'updates' },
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
