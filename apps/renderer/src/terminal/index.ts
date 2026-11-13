/**
 * The renderer's only entry into subsystem E's terminal (E owns every other file in this folder).
 * Nothing outside this folder may call `fit()` or resize a PTY (boundary.test.ts, and E's
 * pty-resize-invariant.test.ts). xterm is not re-exported here: the app uses `createLazyRegistry`
 * so xterm loads on the first terminal mount; tests that need the eager registry import
 * `./default-registry` directly.
 */
export { TerminalRegistryProvider, useOptionalTerminalRegistry, useTerminalRegistry } from './TerminalRegistryContext.js';
// TerminalView is not re-exported. This barrel is on the first window (registry, copy, find).
// A re-export puts the view in that chunk and the HTML preloads it. Import `./TerminalView.js`.
export { OpenInTerminalButton, type OpenInTerminalButtonProps } from './OpenInTerminalButton.js';
export type { TerminalRegistry } from './terminal-registry.js';
export { createLazyRegistry } from './lazy-registry.js';
export type { HostClient as TerminalHostClient } from './transport.js';
export { TerminalCopyKeys } from './TerminalCopyKeys.js';
export { copyPlainText, copyTerminalOutput, saveTerminalOutput, terminalCopyEntries, type CopySource } from './copy-action.js';
export { focusedTerminalView, openTerminalFind } from './find-event.js';
