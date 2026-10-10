/** The renderer's single config entry point (subpath import `#config`); everything comes from @idx/protocol. */
export {
  PRODUCT_NAME, APP_ID, RENDERER, DEFAULT_PROFILE_ID, SANDBOX_CLEANUP_MAX_DAYS, MODELS, URGENT_ATTENTION_KINDS,
  PERMISSION_MODES, PERMISSION_MODE_IDS, DEFAULT_PERMISSION_MODE, permissionModeInfo, LAYOUT, PERF, HISTORY,
  SHORTCUTS, SHORTCUT_SCOPE_LABELS, shortcutInfo, keysFor,
} from '@idx/protocol/config';
export type { ShortcutId, ShortcutInfo, ShortcutScope } from '@idx/protocol/config';
