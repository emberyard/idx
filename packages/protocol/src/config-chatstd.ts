/**
 * Words and the one default for the chat surface: where a new chat works, the workers line,
 * the branch-menu tick, the first Run-without-asking confirm, and the model-switch line.
 */

/** Effort words a picker may put in parentheses. Only these become " · Word". */
const EFFORT_WORDS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'minimal']);

export const CHAT_SURFACE = {
  /** A chat the person starts works in the project folder until they tick the branch menu. */
  defaultOwnCopy: false,
  workers: {
    open: 'Open agents',
  },
  copy: {
    tick: 'Work in a copy',
    hint: 'The agent edits a private copy. Your files change only when you bring the changes in.',
    suffix: 'copy',
    bring: 'Bring changes into the project',
    nothing: 'Nothing new to bring in.',
    brought: (n: number) => (n === 1 ? 'Brought 1 file into the project.' : `Brought ${n} files into the project.`),
    couldNot: 'Could not bring the changes in. Nothing was changed.',
  },
  bypass: {
    confirm: 'Runs every command without asking, including publishing, spending and deleting.',
    turnOn: 'Turn on',
    cancel: 'Cancel',
  },
  switched: (name: string) => `Switched to ${name}`,
  hand: 'Hand to workers…',
} as const;

/** The one line above the context row. Null when this chat has no workers. */
export function workersLine(working: number, needs: number, total: number): { text: string; needs: string | null } | null {
  if (total <= 0) return null;
  const need = needs <= 0 ? null : needs === 1 ? '1 needs you' : `${needs} needs you`;
  if (working <= 0) return { text: total === 1 ? '1 worker' : `${total} workers`, needs: need };
  const text = working === 1 ? '1 worker working' : `${working} workers working`;
  return { text, needs: need };
}

/** The branch chip: "main", or "main · copy" when this chat works in a copy. */
export function branchChipText(branch: string, copy: boolean): string {
  return copy ? `${branch} · ${CHAT_SURFACE.copy.suffix}` : branch;
}

/**
 * One name for a model. A trailing parenthetical that is an effort word becomes " · Word"
 * ("Gemini 3.8 Flash (High)" and "Gemini 3.8 Flash · High" are the same name). Any other
 * parenthesis stays, so "Default (recommended)" is left as written.
 */
export function effortParenToDot(name: string): string {
  const m = /^(.*?)\s+\(([^)]+)\)\s*$/.exec(name);
  if (!m) return name;
  const word = m[2]!.trim();
  if (!EFFORT_WORDS.has(word.toLowerCase())) return name;
  return `${m[1]!.trimEnd()} · ${word}`;
}

const PATH_START = /^(?:[A-Za-z]:[\\/]|~\/|\/|\.\/|\.\.\/)/;

/** A line that is nothing but a path (a sentence that mentions a path is kept). */
export function lineIsOnlyPath(line: string): boolean {
  if (line === '' || /\s/.test(line) || /^https?:\/\//i.test(line)) return false;
  if (PATH_START.test(line)) return true;
  return line.includes('/') || line.includes('\\');
}

/** Drop leading blank lines, a line that is only a path, and a line that starts with "Directory:". */
export function skipLead(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const t = lines[i]!.trim();
    if (t === '' || lineIsOnlyPath(t)) { i += 1; continue; }
    if (/^directory:/i.test(t)) {
      const parts = t.replace(/^directory:\s*/i, '').trim().split(/\s+/).filter(Boolean);
      const first = parts[0] ?? '';
      const onlyPath = parts.length === 0 || (parts.length === 1 && (lineIsOnlyPath(first) || PATH_START.test(first)));
      const later = lines.slice(i + 1).some((l) => l.trim() !== '');
      // A Directory line of its own is skipped. One collapsed line keeps the sentence after the path.
      if (onlyPath || later) { i += 1; continue; }
      if (parts.length > 1 && (lineIsOnlyPath(first) || PATH_START.test(first))) return parts.slice(1).join(' ');
      return parts.join(' ');
    }
    break;
  }
  return lines.slice(i).join('\n').trim();
}
