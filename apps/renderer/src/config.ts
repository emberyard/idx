/** The renderer's single config entry point (subpath import `#config`); everything comes from @idx/protocol. */
export {
  PRODUCT_NAME, APP_ID, RENDERER, DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, QUICK_CHAT_NAME_PREFIX, QUICK_CHAT_ID_LENGTH, SANDBOX_CLEANUP_MAX_DAYS, MODELS, URGENT_ATTENTION_KINDS,
  PERMISSION_MODES, PERMISSION_MODE_IDS, DEFAULT_PERMISSION_MODE, permissionModeInfo, LAYOUT, PERF, HISTORY, LIFECYCLE,
  CLAUDE_CLI, GEMINI_CLI, GEMINI_ERRORS, GEMINI_AUTH_LABELS, SHORTCUTS, SHORTCUT_SCOPE_LABELS, shortcutInfo, keysFor, EDITORS, EDITOR_IDS, SYSTEM_EDITOR_LABEL, editorLabel, OPEN_IN, GEMINI_SIGN_IN, FILES_PANEL, COMPOSER, ABOUT, UPDATE_PILL, UNITS, DAY_MS, SEARCH, MCP, SECRETS,
} from '@idx/protocol/config';
export { DATA_REMOVAL } from '@idx/protocol/config-desktop';
export type { ShortcutId, ShortcutInfo, ShortcutScope, EditorChoice, EditorId, GeminiSignIn, OpenInTarget } from '@idx/protocol/config';
