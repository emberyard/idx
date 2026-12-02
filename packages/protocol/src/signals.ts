import { z } from 'zod';
import { SIGNAL_AGENTS, SIGNAL_ERRORS, SIGNAL_FEATURES, SIGNALS } from './config-signals.js';

const count = z.number().int().min(0).max(1_000_000);
const agent = z.enum(SIGNAL_AGENTS);

/**
 * Ticket 1583: the one document sent once a day. Strict: a key that is not listed cannot be present, and every id is an enum from
 * `config-signals.ts`. Free text has no field to live in. The document is built only through `buildSignalsDoc`.
 */
export const SIGNALS_DOC = z.strictObject({
  v: z.literal(SIGNALS.schemaVersion),
  install: z.string().uuid(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  app: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-[0-9A-Za-z.]{1,20})?$/),
  channel: z.enum(['stable', 'nightly']),
  os: z.string().regex(/^\d{1,3}\.\d{1,2}$/),
  chip: z.enum(['arm64', 'x64']),
  locale: z.string().regex(/^[a-z]{2,3}$/),
  agents: z.array(agent).max(SIGNAL_AGENTS.length),
  chats: z.partialRecord(agent, count),
  replies: z.partialRecord(agent, count),
  features: z.partialRecord(z.enum(SIGNAL_FEATURES), count),
  errors: z.partialRecord(z.enum(SIGNAL_ERRORS), count),
  minutes: z.number().int().min(0).max(1440).optional(),
});
export type SignalsDoc = z.infer<typeof SIGNALS_DOC>;

/** Counts kept for one day. */
export interface SignalsDay {
  chats: Record<string, number>;
  replies: Record<string, number>;
  features: Record<string, number>;
  errors: Record<string, number>;
  /** Milliseconds an app window was in front; absent = not measured that day. */
  frontMs?: number | undefined;
}

export interface SignalsFacts {
  install: string;
  day: string;
  app: string;
  channel: 'stable' | 'nightly';
  /** macOS version string, like 15.4.1 or 26.0. Cut to major.minor. */
  osVersion: string;
  arch: string;
  /** Any locale tag, like en-US or pt_BR. Cut to the language. */
  locale: string;
  agents: readonly string[];
}

const only = <K extends string>(src: Record<string, number>, keys: readonly K[]): Partial<Record<K, number>> => {
  const out: Partial<Record<K, number>> = {};
  for (const k of keys) { const n = src[k]; if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.min(Math.floor(n), 1_000_000); }
  return out;
};

/** The agent id the document may carry: a built-in id as is, anything else is `custom`. */
export const signalAgent = (id: string): (typeof SIGNAL_AGENTS)[number] => ((SIGNAL_AGENTS as readonly string[]).includes(id) && id !== 'custom' ? (id as (typeof SIGNAL_AGENTS)[number]) : 'custom');

/** `15.4.1` -> `15.4`; anything that is not a version -> `0.0`. */
export const osMajorMinor = (v: string): string => { const m = /^(\d{1,3})\.(\d{1,2})/.exec(v.trim()); return m ? `${m[1]}.${m[2]}` : '0.0'; };
/** `en-US` -> `en`; anything that is not a language code -> `und`. */
export const localeLanguage = (l: string): string => { const m = /^([A-Za-z]{2,3})(?:[-_]|$)/.exec(l.trim()); return m ? m[1]!.toLowerCase() : 'und'; };

/** The only way a document is made: values are cut down to the enums, then parsed by the strict schema. Throws on a bad shape. */
export function buildSignalsDoc(facts: SignalsFacts, d: SignalsDay): SignalsDoc {
  const agentSet = [...new Set(facts.agents.map(signalAgent))];
  const fold = (src: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(src)) { const a = signalAgent(k); out[a] = (out[a] ?? 0) + n; }
    return out;
  };
  const minutes = typeof d.frontMs === 'number' && d.frontMs >= 0 ? Math.min(1440, Math.floor(d.frontMs / 60_000)) : undefined;
  return SIGNALS_DOC.parse({
    v: SIGNALS.schemaVersion, install: facts.install, day: facts.day, app: facts.app, channel: facts.channel,
    os: osMajorMinor(facts.osVersion), chip: facts.arch === 'arm64' ? 'arm64' : 'x64', locale: localeLanguage(facts.locale),
    agents: agentSet,
    chats: only(fold(d.chats), SIGNAL_AGENTS), replies: only(fold(d.replies), SIGNAL_AGENTS),
    features: only(d.features, SIGNAL_FEATURES), errors: only(d.errors, SIGNAL_ERRORS),
    ...(minutes === undefined ? {} : { minutes }),
  });
}
