import { VENICE, parseVeniceModels, veniceIdOf, type VeniceMeta } from '@idx/protocol/config-venice';
import type { ModelInfo } from '@idx/protocol/schemas';

export type VeniceFetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface VeniceCatalogDeps {
  /** Labs `opencode.venice-catalog`: false = no request is made and rows get nothing. */
  allowed: () => boolean;
  now: () => number;
  fetch?: VeniceFetch | undefined;
  log?: ((msg: string) => void) | undefined;
}

/**
 * IDX-1700: Venice's own public model list (price, privacy tier, uncensored), joined onto OpenCode's `venice/*` rows.
 * One read-only GET of `/models?type=text` with no key and no body: it cannot cost anything and sends no prompt. The answer is kept
 * `VENICE.ttlMs`; a failure keeps the last good answer (or none), is not retried for `failureBackoffMs`, and means "not reported" for the rows.
 * Never started at host start: only a list that already holds a `venice/*` row asks.
 */
export class VeniceCatalog {
  private cache: { at: number; map: ReadonlyMap<string, VeniceMeta> } | null = null;
  private failedAt: number | null = null;
  private inflight: Promise<ReadonlyMap<string, VeniceMeta> | null> | null = null;
  private readonly doFetch: VeniceFetch;

  constructor(private readonly deps: VeniceCatalogDeps) {
    this.doFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  }

  /** The list, from the cache when fresh; null when it could not be read. Waits at most `VENICE.timeoutMs`. */
  async lookup(): Promise<ReadonlyMap<string, VeniceMeta> | null> {
    if (!this.deps.allowed()) return null;
    const now = this.deps.now();
    if (this.cache && now - this.cache.at < VENICE.ttlMs) return this.cache.map;
    if (this.failedAt !== null && now - this.failedAt < VENICE.failureBackoffMs) return this.cache?.map ?? null;
    this.inflight ??= this.read().finally(() => { this.inflight = null; });
    return (await this.inflight) ?? this.cache?.map ?? null;
  }

  private async read(): Promise<ReadonlyMap<string, VeniceMeta> | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), VENICE.timeoutMs);
    timer.unref?.();
    try {
      const res = await this.doFetch(VENICE.url, { signal: ctl.signal, headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > VENICE.maxBytes) throw new Error('answer too large');
      const map = parseVeniceModels(JSON.parse(text));
      if (map === null || map.size === 0) throw new Error('unexpected answer shape');
      this.cache = { at: this.deps.now(), map };
      this.failedAt = null;
      return map;
    } catch (e) {
      this.failedAt = this.deps.now();
      this.deps.log?.(`venice catalog: not read (${e instanceof Error ? e.message : 'failed'})`); // never the key (none is sent) or a body
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The same list with Venice's facts on every `venice/*` model Venice listed. A model it did not list, or any list when Venice could not be
   * read, comes back unchanged (the row then says "not reported"). Does nothing, and asks nothing, for a list with no Venice model.
   */
  async join(models: readonly ModelInfo[]): Promise<ModelInfo[]> {
    if (!models.some((m) => veniceIdOf(m.value) !== null)) return [...models];
    const map = await this.lookup();
    if (map === null) return [...models];
    return models.map((m) => {
      const id = veniceIdOf(m.value);
      const v = id === null ? undefined : map.get(id);
      if (!v) return m;
      return {
        ...m,
        venice: {
          ...(v.inputPerM !== null ? { inputPerM: v.inputPerM } : {}),
          ...(v.outputPerM !== null ? { outputPerM: v.outputPerM } : {}),
          ...(v.privacy !== null ? { privacy: v.privacy } : {}),
          uncensored: v.uncensored,
        },
      };
    });
  }
}
