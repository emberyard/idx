/**
 * The renderer's only entry into subsystem E's terminal. At merge E's real files replace the
 * `// STUB` siblings; this barrel stays. Nothing outside this folder may call `fit()` or resize a PTY.
 */
export { TerminalRegistryProvider, useTerminalRegistry } from './TerminalRegistryContext.js';
export { TerminalView, type TerminalViewProps } from './TerminalView.js';
export { OpenInTerminalButton, type OpenInTerminalButtonProps } from './OpenInTerminalButton.js';
export { TerminalRegistry } from './terminal-registry.js';
export { createDefaultRegistry } from './default-registry.js';
export type { HostClient as TerminalHostClient } from './transport.js';
