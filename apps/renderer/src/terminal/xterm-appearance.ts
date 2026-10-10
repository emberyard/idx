// STUB: replaced by subsystem E at merge.
export type CssVarReader = (name: string) => string;
export interface TerminalAppearance { theme: Record<string, string>; fontFamily?: string; fontSize?: number }
export function readTerminalAppearance(_read: CssVarReader): TerminalAppearance { return { theme: {} }; }
export function cssVarReader(el: Element = document.documentElement): CssVarReader {
  const style = getComputedStyle(el);
  return (name) => style.getPropertyValue(name);
}
