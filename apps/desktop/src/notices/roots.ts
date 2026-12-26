/** Shipping workspace packages (relative to apps/desktop) whose production dependencies are listed. */
export const NOTICES_ROOTS = ['.', '../renderer'] as const;
/** Ships as the runtime but is a dev dependency of the desktop app. */
export const NOTICES_EXTRA = ['electron'] as const;
/**
 * IDX-670: files that ship inside the renderer bundle but are not npm packages (the New look fonts). Each folder holds the
 * licence text next to the files; the entry is listed with that text verbatim (SIL OFL 1.1 asks for it to travel with the fonts).
 */
export const NOTICES_VENDORED = [
  { name: 'Inter (font)', version: '4.1', license: 'OFL-1.1', repository: 'https://github.com/rsms/inter', dir: '../renderer/src/assets/fonts/inter' },
  { name: 'JetBrains Mono (font)', version: '2.304', license: 'OFL-1.1', repository: 'https://github.com/JetBrains/JetBrainsMono', dir: '../renderer/src/assets/fonts/jetbrains-mono' },
  // IDX-1674: the company marks bundled in packages/protocol/src/brand-icons.ts (Claude, Cursor, Mistral AI, Qwen, Meta and others). CC0 asks for nothing; the text travels with them anyway.
  { name: 'simple-icons (company marks)', version: '16.40.0', license: 'CC0-1.0', repository: 'https://github.com/simple-icons/simple-icons', dir: '../renderer/src/assets/marks/simple-icons' },
  // ticket 1777: the file-type and folder icons in apps/renderer/src/assets/file-icons/material (the full upstream set, ticket 1794; MIT asks for its notice to travel with them).
  { name: 'Material Icon Theme (file icons)', version: '5.41.0', license: 'MIT', repository: 'https://github.com/material-extensions/vscode-material-icon-theme', dir: '../renderer/src/assets/file-icons/material' },
] as const;
