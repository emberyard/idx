import { WORKING_RULES } from './config.js';

/** IDX-547: what one layer says about one rule. Absent field = that layer has no opinion. */
export interface RuleOverride { on?: boolean | undefined; text?: string | undefined }
export type RuleOverrides = Readonly<Record<string, RuleOverride | undefined>>;
export type RuleSource = 'built-in' | 'user' | 'project';

export interface ResolvedRule {
  id: string;
  title: string;
  summary: string;
  on: boolean;
  /** The text in force (an edit, or the default). */
  text: string;
  defaultText: string;
  defaultOn: boolean;
  /** The layer that decided on/off or the text, the most specific one that said anything. */
  source: RuleSource;
  edited: boolean;
}

export interface ResolveInput {
  /** Master switch; false sends nothing. Undefined = on. */
  enabled?: boolean | undefined;
  user?: RuleOverrides | undefined;
  project?: RuleOverrides | undefined;
  /** IDX-509: the pack header in force (a layered-defaults text); absent = the built-in header. */
  header?: string | undefined;
}

const usableText = (t: string | undefined): string | undefined => {
  const v = t?.trim();
  return v ? v.slice(0, WORKING_RULES.textMaxChars) : undefined;
};

/** Project > user > built-in, per rule. A blank edited text means "no edit". */
export function resolveRules(input: ResolveInput = {}): ResolvedRule[] {
  return WORKING_RULES.rules.map((r) => {
    const p = input.project?.[r.id];
    const u = input.user?.[r.id];
    const pText = usableText(p?.text);
    const uText = usableText(u?.text);
    const on = p?.on ?? u?.on ?? r.defaultOn;
    const text = pText ?? uText ?? r.text;
    const source: RuleSource = p && (p.on !== undefined || pText !== undefined) ? 'project' : u && (u.on !== undefined || uText !== undefined) ? 'user' : 'built-in';
    return { id: r.id, title: r.title, summary: r.summary, on, text, defaultText: r.text, defaultOn: r.defaultOn, source, edited: text !== r.text };
  });
}

/** The exact text sent: header + each enabled rule as `## Title` and its text. Empty when the master switch is off or no rule is on. */
export function composePack(input: ResolveInput = {}): { text: string; ruleIds: string[] } {
  if (input.enabled === false) return { text: '', ruleIds: [] };
  const on = resolveRules(input).filter((r) => r.on);
  if (on.length === 0) return { text: '', ruleIds: [] };
  const body = on.map((r) => `## ${r.title}\n${r.text}`).join('\n\n');
  return { text: `${input.header ?? WORKING_RULES.packHeader}\n\n${body}`, ruleIds: on.map((r) => r.id) };
}

/** The shipped markdown default file: every built-in rule with its default state, rendered from the table. */
export function renderDefaultMarkdown(): string {
  const parts = WORKING_RULES.rules.map((r) => `## ${r.title}\n\n<!-- id: ${r.id}; default: ${r.defaultOn ? 'on' : 'off'} -->\n${r.text}`);
  return `# Working rules (default)\n\nThe built-in text IDX sends to every chat. Edit rules in Settings > Tools and memory > Memory and instructions > Working rules; this file is the reset target.\n\n${parts.join('\n\n')}\n`;
}

export type RulesChannel = 'system-prompt' | 'first-turn' | 'none';
/** Delivery channel for a chat's CLI kind. */
export function channelFor(kind: string): RulesChannel {
  const c = (WORKING_RULES.channels as Record<string, RulesChannel>)[kind];
  return c ?? 'none';
}
