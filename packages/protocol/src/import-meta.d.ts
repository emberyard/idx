/** Vite rewrites `import.meta.glob` at bundle time. This program does not load Vite's client types. */
interface ImportMeta {
  glob(pattern: string, options?: { eager?: boolean; import?: string }): Record<string, unknown>;
}
