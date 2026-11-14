import type { PanelTab } from '../src/host/rpc';
import type { BrowserLoadErrorKind } from '@idx/protocol/config';

/** One capture of the real App. Names are the story ids (`screens--<name>`). */
export type LabScene =
  | 'new-chat'
  | 'answer'
  | 'work'
  | 'approval-safe'
  | 'approval-caution'
  | 'approval-serious'
  | 'settings'
  | 'appearance'
  | 'sidebar'
  | 'model'
  | 'usage'
  | 'bypass'
  | 'hold-long'
  | 'hold-short'
  | 'labs'
  | 'turn-empty'
  | 'quiet'
  | 'remove'
  | 'chat-options'
  | 'age'
  | 'snooze'
  | 'question'
  | 'mcp'
  | 'changes-few'
  | 'changes-many'
  | 'changes-binary'
  | 'changes-renamed'
  | 'changes-conflict'
  | 'file-viewer'
  | 'file-menu'
  | 'terminal-tabs'
  | 'terminal-menu'
  | 'terminal-confirm'
  | 'browser-tabs'
  | 'browser-dns'
  | 'browser-refused'
  | 'browser-timeout'
  | 'browser-offline'
  | 'browser-cert'
  | 'browser-not-found'
  | 'browser-blocked'
  | 'browser-unsupported'
  | 'browser-blank'
  | 'browser-other'
  | 'browser-menu'
  | 'browser-tab-menu'
  | 'browser-address-menu'
  | 'browser-dev-menu'
  | 'permissions'
  | 'bypass-ask'
  | 'panel-menu'
  | 'chat-menu'
  | 'session-menu'
  | 'project-menu'
  | 'section-menu'
  | 'answer-menu'
  | 'message-menu'
  | 'toasts'
  | 'toasts-warn'
  | 'tooltips'
  | 'palette';

/** Error page the browser scene is showing. Absent for tab chrome and menus. */
export const BROWSER_ERROR: Partial<Record<LabScene, BrowserLoadErrorKind>> = {
  'browser-dns': 'dns',
  'browser-refused': 'refused',
  'browser-timeout': 'timeout',
  'browser-offline': 'offline',
  'browser-cert': 'cert',
  'browser-not-found': 'notFound',
  'browser-blocked': 'blocked',
  'browser-unsupported': 'unsupported',
  'browser-blank': 'blank',
  'browser-other': 'other',
};

const PANEL: Partial<Record<LabScene, PanelTab>> = {
  'changes-few': 'diff',
  'changes-many': 'diff',
  'changes-binary': 'diff',
  'changes-renamed': 'diff',
  'changes-conflict': 'diff',
  'file-viewer': 'files',
  'file-menu': 'files',
  'terminal-tabs': 'terminal',
  'terminal-menu': 'terminal',
  'terminal-confirm': 'terminal',
  'browser-tabs': 'browser',
  'browser-dns': 'browser',
  'browser-refused': 'browser',
  'browser-timeout': 'browser',
  'browser-offline': 'browser',
  'browser-cert': 'browser',
  'browser-not-found': 'browser',
  'browser-blocked': 'browser',
  'browser-unsupported': 'browser',
  'browser-blank': 'browser',
  'browser-other': 'browser',
  'browser-menu': 'browser',
  'browser-tab-menu': 'browser',
  'browser-address-menu': 'browser',
  'browser-dev-menu': 'browser',
  'panel-menu': 'files',
  tooltips: 'files',
};

/** Right panel tab for this scene. Null keeps the panel closed (the chat shots). */
export function scenePanel(scene: LabScene): PanelTab | null {
  return PANEL[scene] ?? null;
}

/** Scenes that paint a menu, dialog, toast or file after boot. The shot waits for `data-lab-ready`. */
const WAITS = new Set<LabScene>([
  'model', 'usage',
  'changes-few', 'changes-many', 'changes-binary', 'changes-renamed', 'changes-conflict',
  'file-viewer', 'file-menu',
  'terminal-tabs', 'terminal-menu', 'terminal-confirm',
  'browser-tabs', 'browser-dns', 'browser-refused', 'browser-timeout', 'browser-offline', 'browser-cert',
  'browser-not-found', 'browser-blocked', 'browser-unsupported', 'browser-blank', 'browser-other',
  'browser-menu', 'browser-tab-menu', 'browser-address-menu', 'browser-dev-menu',
  'permissions', 'bypass-ask', 'panel-menu', 'chat-menu', 'session-menu', 'project-menu', 'section-menu',
  'answer-menu', 'message-menu', 'toasts', 'toasts-warn', 'tooltips', 'palette',
]);

export function sceneWaits(scene: LabScene): boolean {
  return WAITS.has(scene);
}

/** Hovered after the scene is ready. The tooltip delay is 500ms; the shot waits longer. */
export function sceneTip(scene: LabScene): string | null {
  return scene === 'tooltips' ? '[aria-label="Close panel"]' : null;
}

export function isBrowserScene(scene: LabScene): boolean {
  return scene.startsWith('browser-');
}

export function isDiffScene(scene: LabScene): boolean {
  return scene.startsWith('changes-');
}
