/**
 * Re-exports the Bypass table. The values live in config.ts: that file is loaded by plain Node
 * (apps/desktop/scripts/dev-app-plan.ts and the packaging scripts) and must not import a relative module.
 * Importers and the package export "./config-bypass" stay on this path.
 */
export {
  BYPASS_HELD,
  BYPASS_ASK_PHRASE,
  BYPASS_ASKS_NONE,
  BYPASS_ASKS_CHOOSE,
  bypassAsksSentence,
  heldCategoryOf,
  heldKeyLabel,
  type HeldCategory,
  type SettableHeld,
} from './config.js';
