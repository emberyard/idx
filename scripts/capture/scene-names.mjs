// IDX-1245: scene ids the real-app capture walks, in order. The UI sweep probes the same list, and
// scripts/capture/real-app.mjs throws when its scenes drift from this list.
export const REAL_SCENE_NAMES = [
  'empty', 'one-chat', 'tools', 'approval', 'error', 'queued', 'running-panel', 'bypass', 'running', 'working',
  'settings-capabilities', 'settings-general', 'settings-notifications', 'settings-appearance', 'settings-shortcuts',
  'settings-profiles', 'settings-connections', 'settings-phone', 'settings-rules',
  'settings-permissions', 'settings-data', 'settings-labs', 'settings-diagnostics', 'settings-about',
  'inbox', 'activity', 'projects', 'command-palette', 'long-title', 'long-message',
];
