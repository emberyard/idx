import { RENDERER } from '#config';
import { FilePen, FileSearch, Globe, type LucideIcon, SquareTerminal, Wrench } from 'lucide-react';

const field = (input: unknown, key: string): string | null => {
  if (input && typeof input === 'object' && key in input) {
    const v = (input as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : null;
  }
  return null;
};

export function toolSummary(name: string, input: unknown): string {
  const byTool: Record<string, string> = { Bash: 'command', Read: 'file_path', Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', Grep: 'pattern', Glob: 'pattern', WebFetch: 'url', WebSearch: 'query' };
  const key = byTool[name];
  return (key ? field(input, key) : null) ?? JSON.stringify(input ?? {}).slice(0, RENDERER.toolSummaryMaxChars);
}

export function toolIcon(name: string): LucideIcon {
  if (name === 'Bash') return SquareTerminal;
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return FilePen;
  if (['Read', 'Grep', 'Glob'].includes(name)) return FileSearch;
  if (name.startsWith('Web')) return Globe;
  return Wrench;
}
