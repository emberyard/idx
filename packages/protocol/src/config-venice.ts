/**
 * IDX-1700: Venice (api.venice.ai) as a model source inside OpenCode. OpenCode lists a `venice/<id>` model with no price, privacy tier or
 * uncensored mark, so the host joins Venice's own public model list onto those rows: price per million tokens, privacy tier, and the
 * uncensored flag. Read-only (`GET /models?type=text`, no key, no chat call, no cost); a failed read is "Not reported", never 0.
 * Fields relied on, captured 13 Dec 2026 (fixture apps/host/test/fixtures/venice-models-2026-12-13.json):
 *   `data[].id`, `data[].model_spec.pricing.{input,output}.usd` (USD per 1M tokens), `data[].model_spec.privacy` ("private" | "anonymized"),
 *   `data[].model_spec.capabilities.supportsE2EE` (true = end-to-end encrypted), `data[].model_spec.uncensored` (true; absent otherwise).
 * Pure and browser-safe: no node built-ins.
 */

export const VENICE = {
  /** The OpenCode provider id a Venice model value starts with ("venice/venice-uncensored-1-2"). */
  provider: 'venice',
  url: 'https://api.venice.ai/api/v1/models?type=text',
  /** One answer is reused this long; a stale one is replaced on the next ask. */
  ttlMs: 6 * 60 * 60 * 1000,
  /** A failed read is not retried for this long. */
  failureBackoffMs: 5 * 60 * 1000,
  /** The picker waits at most this long for the list; the rows show without it. */
  timeoutMs: 4000,
  /** Largest answer read (bytes). The real one is about 180 KB. */
  maxBytes: 4 * 1024 * 1024,
  /** Labs row: it talks to a host the app did not talk to before. */
  labId: 'opencode.venice-catalog',
} as const;

export type VenicePrivacy = 'private' | 'anonymized' | 'e2ee';

/** What Venice said about one model. `null` = not reported (never 0). */
export interface VeniceMeta {
  /** USD per 1,000,000 input tokens. */
  inputPerM: number | null;
  /** USD per 1,000,000 output tokens. */
  outputPerM: number | null;
  privacy: VenicePrivacy | null;
  uncensored: boolean;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const usd = (x: unknown): number | null => {
  if (!isObj(x)) return null;
  const v = x.usd;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
};

/**
 * Venice's `/models` answer to one entry per model id. Returns null when the answer is not the known shape (no `data` array); an entry
 * of the wrong shape is skipped, never guessed. A field that is missing or of the wrong type reads as not reported.
 */
export function parseVeniceModels(json: unknown): ReadonlyMap<string, VeniceMeta> | null {
  if (!isObj(json) || !Array.isArray(json.data)) return null;
  const out = new Map<string, VeniceMeta>();
  for (const m of json.data) {
    if (!isObj(m) || typeof m.id !== 'string' || m.id === '' || !isObj(m.model_spec)) continue;
    const spec = m.model_spec;
    const pricing = isObj(spec.pricing) ? spec.pricing : {};
    const caps = isObj(spec.capabilities) ? spec.capabilities : {};
    const privacy: VenicePrivacy | null = caps.supportsE2EE === true ? 'e2ee' : spec.privacy === 'private' || spec.privacy === 'anonymized' ? spec.privacy : null;
    out.set(m.id, { inputPerM: usd(pricing.input), outputPerM: usd(pricing.output), privacy, uncensored: spec.uncensored === true });
  }
  return out;
}

/** The Venice model id of an OpenCode value ("venice/glm-5-3-flash-uncensored" -> "glm-5-3-flash-uncensored"), or null for any other provider. */
export function veniceIdOf(value: string): string | null {
  const p = `${VENICE.provider}/`;
  return value.startsWith(p) && value.length > p.length ? value.slice(p.length) : null;
}
