import { CAPABILITIES_PAGE } from './config-default-on.js';
import type { SettingsEntryId } from './config-settings-homes.js';

/**
 * The Settings list a person sees. Stored pages keep their ids; this catalogue only names, orders and filters them.
 * Search words are not shown. Toolbox stays in the list on every flavour: the page holds the shared tools.
 */
export type LookId =
  | 'capabilities' | 'agents' | 'limits' | 'chats' | 'memory' | 'toolbox' | 'phone' | 'voice'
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
    { id: 'limits', label: 'Limits', section: 'notifications', words: 'spend money budget usage cap alerts dollars limits', icon: 'Gauge' },
    { id: 'chats', label: 'Chats', section: 'general', only: CHATS_SECTIONS, words: 'new chats links files restart terminals browser general', icon: 'MessageSquare' },
    { id: 'memory', label: 'Memory and instructions', section: 'rules', words: 'memory instructions rules lessons context', icon: 'ListChecks' },
    { id: 'toolbox', label: 'Toolbox', section: 'connections', words: 'connections tools jira integrations mcp', icon: 'Plug' },
    { id: 'phone', label: 'Phone', section: 'phone', words: 'mobile iphone remote pair', icon: 'Smartphone' },
    { id: 'voice', label: 'Voice', section: 'general', only: ['Dictation'], words: 'dictation microphone speech talk voice', icon: 'Mic' },
    { id: 'notifications', label: 'Notifications', section: 'notifications', except: ['Spend alerts'], words: 'alerts sound banner email watch phone', icon: 'Bell' },
    { id: 'appearance', label: 'Appearance', section: 'appearance', also: ['shortcuts'], words: 'look theme colours colors dark light display size zoom font keyboard shortcuts', icon: 'Palette' },
    { id: 'privacy', label: 'Data and privacy', section: 'data', also: ['permissions'], words: 'storage backups disk delete privacy archive trust approvals allow', icon: 'ShieldCheck' },
    { id: 'labs', label: 'Labs', section: 'labs', words: 'experiments beta features', icon: 'FlaskConical' },
    { id: 'updates', label: 'About and updates', section: 'about', also: ['diagnostics'], alsoClosed: true, words: 'version updates licence notices diagnostics health logs', icon: 'Info' },
  ] satisfies readonly SettingsLookItem[],
} as const;
