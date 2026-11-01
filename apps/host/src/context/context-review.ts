import { existsSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { reviewContextFlags, type ReviewMemoryLine } from '@idx/protocol/context-review';
import type { ContextReviewResult } from '@idx/protocol/schemas';

/**
 * Ticket 757 slice 2. A path is in the repo when it is a file under the project folder.
 * A path that escapes the folder is missing. Nothing is written.
 */
export function pathInProject(projectPath: string, path: string): boolean {
  const root = resolve(projectPath);
  const abs = isAbsolute(path) ? resolve(path) : resolve(root, path);
  if (abs !== root && !abs.startsWith(root + sep)) return false;
  return existsSync(abs);
}

export function answerContextReview(input: {
  text: string;
  at: number;
  compaction: boolean;
  projectPath: string | null;
  memory: readonly ReviewMemoryLine[];
  allowed: boolean;
}): ContextReviewResult {
  if (!input.allowed || !input.projectPath) return { flags: [] };
  const root = input.projectPath;
  return {
    flags: reviewContextFlags({
      text: input.text,
      at: input.at,
      compaction: input.compaction,
      memory: input.memory,
      inRepo: (path) => pathInProject(root, path),
    }),
  };
}
