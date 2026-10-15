import { Bot, ClipboardList, FilePen, FileSearch, Globe, ListChecks, type LucideIcon, MessageCircleQuestion, Plug, SquareTerminal, Wrench } from 'lucide-react';
import { mcpName, toolSummary as summary } from './toolSteps';

/** One line for a tool call: the command, the path, the pattern… (permission cards, the live "Working…" step). */
export function toolSummary(name: string, input: unknown, rel?: (p: string) => string): string {
  return summary(name, input, rel);
}

export function toolIcon(name: string): LucideIcon {
  if (name === 'Bash') return SquareTerminal;
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return FilePen;
  if (['Read', 'Grep', 'Glob'].includes(name)) return FileSearch;
  if (name.startsWith('Web')) return Globe;
  if (name === 'Agent' || name === 'Task') return Bot;
  if (name === 'ExitPlanMode') return ClipboardList;
  if (name === 'AskUserQuestion') return MessageCircleQuestion;
  if (name === 'TodoWrite' || name === 'write_todos' || ['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(name)) return ListChecks;
  if (mcpName(name)) return Plug;
  return Wrench;
}
