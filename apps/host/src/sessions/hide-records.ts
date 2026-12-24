import type { Message, Permission } from '@idx/protocol/schemas';
import { hideSecrets, hideSecretsIn, hideValues, secretValues } from '@idx/protocol/secret-mask';

/**
 * Ticket 1909: what a stored row may hold. Every chat row passes `parts` before it is written or shown, every request `permission`.
 *
 * Hidden: a tool's input, its output, the agent's thinking, tasks, notices. Left as said: the words of a message (the person's and the
 * agent's reply) and a `!` command the person ran, because those are read back word for word (a queued message is found by its text, a
 * command is brought back with Up). A question, a form and a plan are left too: their answers are matched by the question's own words.
 */

const ASKS = new Set(['AskUserQuestion', 'ExitPlanMode']);
type Part = Message['parts'][number];

export class RecordHider {
  /** The values each recent tool call held, to hide them where its output repeats them. In memory only, never written. */
  private readonly held = new Map<string, readonly string[]>();
  constructor(private readonly max = 500) {}

  /** A driver's parts and a stored message's differ only in optional fields; the same list comes back when nothing changed. */
  parts<P extends { type: Part['type'] }>(list: P[]): P[] {
    let changed = false;
    const next = list.map((p) => { const q = this.part(p as unknown as Part) as unknown as P; if (q !== p) changed = true; return q; });
    return changed ? next : list;
  }

  private part(p: Part): Part {
    switch (p.type) {
      case 'tool_use': {
        if (ASKS.has(p.name)) return p;
        const input = hideSecretsIn(p.input);
        if (input === p.input) return p;
        this.remember(p.id, p.input);
        return { ...p, input };
      }
      case 'tool_result': {
        const values = this.held.get(p.id);
        const plain = hideSecrets(p.output);
        const output = values ? hideValues(plain, values) : plain;
        return output === p.output ? p : { ...p, output };
      }
      case 'thinking': { const text = hideSecrets(p.text); return text === p.text ? p : { ...p, text }; }
      case 'task':
      case 'notice': return hideSecretsIn(p);
      default: return p;
    }
  }

  private remember(id: string, input: unknown): void {
    const values: string[] = [];
    const walk = (v: unknown, depth: number): void => {
      if (typeof v === 'string') values.push(...secretValues(v));
      else if (v !== null && typeof v === 'object' && depth < 6) for (const x of Object.values(v)) walk(x, depth + 1);
    };
    // Files a tool writes are not echoed back; only what runs is.
    const i = (input ?? {}) as { command?: unknown; cmd?: unknown; script?: unknown };
    walk([i.command, i.cmd, i.script], 0);
    if (values.length === 0) return;
    this.held.delete(id);
    this.held.set(id, values);
    if (this.held.size > this.max) this.held.delete(this.held.keys().next().value!);
  }
}

/** True for a request whose words must stay exact: a question, a plan, a form. */
const exact = (p: Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>): boolean => p.isQuestion === true || p.elicitation !== undefined || ASKS.has(p.tool);

/**
 * A request as it is stored and shown. While it waits (`open`), a value that holds anything a shell could act on stays visible, so the card
 * never hides what would run; once answered it is a record and the whole value goes. The agent's own copy lives in its driver, untouched.
 */
export function hidePermission<T extends Permission>(p: T, open: boolean): T {
  return exact(p) ? p : hideSecretsIn(p, { card: open });
}
