import { CLI_MARKUP } from '@idx/protocol/config';
import type { ModelInfo } from '@idx/protocol/schemas';

/** Ticket 1844: "Set model to `Fable 5.2 (claude-fable-5-2)` and saved as ..." -> what follows "Set model to", cleaned. */
const SET = /^Set model to\s+(.+)$/s;

/**
 * Ticket 1844: the model a terminal `/model` chose, read only from the CLI's own local-command report ("Set model to ...") and matched
 * against the chat's own model list. Matching, most exact first: the id in parentheses (a list value or its resolved id), the whole
 * text, then a list name the text starts with. Anything unclear (no list, no match, two different matches) is undefined: the chat keeps
 * its model. Never guessed from chat prose.
 */
export function modelFromCliOutput(title: string, list: readonly ModelInfo[]): string | undefined {
  if (!CLI_MARKUP.modelOutput.test(title)) return undefined;
  const m = SET.exec(title.replace(/\u001b\[[0-9;]*m/g, '').replace(/`/g, '').trim());
  if (!m) return undefined;
  const say = m[1]!.replace(/\s+and saved as\b.*$/is, '').replace(/[.\s]+$/, '').trim().toLowerCase();
  if (say === '') return undefined;
  const real = list.filter((x) => x.value !== 'default' && x.isDefault !== true);
  const paren = /\(([^()]+)\)\s*$/.exec(say)?.[1]?.trim();
  const ids = (x: ModelInfo): string[] => [x.value, x.resolvedModel ?? ''].map((v) => v.toLowerCase()).filter((v) => v !== '');
  if (paren) {
    const hit = real.filter((x) => ids(x).includes(paren));
    if (hit.length === 1) return hit[0]!.value;
  }
  const bare = say.replace(/\s*\([^()]*\)\s*$/, '').trim();
  const exact = real.filter((x) => [...ids(x), x.displayName.toLowerCase()].includes(bare) || [...ids(x), x.displayName.toLowerCase()].includes(say));
  if (exact.length === 1) return exact[0]!.value;
  if (exact.length > 1) return undefined;
  const starts = real.filter((x) => x.displayName !== '' && (bare === x.displayName.toLowerCase() || bare.startsWith(`${x.displayName.toLowerCase()} `)));
  const best = Math.max(0, ...starts.map((x) => x.displayName.length));
  const top = starts.filter((x) => x.displayName.length === best);
  return top.length === 1 ? top[0]!.value : undefined;
}
