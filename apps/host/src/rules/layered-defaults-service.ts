import { LAYERED_DEFAULTS, type LayeredItem } from '@idx/protocol/config-layered-defaults';
import { resolveItem, usableText, type LayerSet, type LayerTexts, type RemoteLayerSource } from '@idx/protocol/layered-defaults';
import type { HostSettings, LayeredDefaultsState, LayeredItemView } from '@idx/protocol/schemas';

const HEADER_ID = 'instruction:pack.header';
const ruleIdOf = (id: string): string | undefined => (id.startsWith(LAYERED_DEFAULTS.rulePrefix) ? id.slice(LAYERED_DEFAULTS.rulePrefix.length) : undefined);

interface Deps {
  settings: { get(): HostSettings; set(p: Partial<HostSettings>): HostSettings };
  labs: { allows(id: string, ctx?: { projectId?: string | null }): boolean };
  /** Reserved slot for signed bundles (later); nothing passes one today. */
  remote?: RemoteLayerSource;
  items?: readonly LayeredItem[];
}

/**
 * IDX-509: layered defaults. Resolves project > user > remote > built-in per item from IDX's own settings (never a file in a project).
 * Working-rule texts are read from, and written to, the Working rules keys, so that page and this one always agree and nothing already
 * stored moves. Templates and instructions apply only while the Labs switch allows it; with it off every consumer reads the built-in text.
 */
export class LayeredDefaultsService {
  private readonly items: readonly LayeredItem[];
  constructor(private readonly deps: Deps) { this.items = deps.items ?? LAYERED_DEFAULTS.items; }

  private known(id: string): LayeredItem {
    const item = this.items.find((i) => i.id === id);
    if (!item) throw new Error(`Unknown item: ${id}`);
    return item;
  }

  /** The texts one scope's own layer holds, for every item. */
  private ownTexts(projectId?: string): LayerTexts {
    const s = this.deps.settings.get();
    const out: Record<string, string | undefined> = {};
    const rules = projectId ? s.workingRulesByProject?.[projectId] : s.workingRules;
    for (const [rid, o] of Object.entries(rules ?? {})) out[`${LAYERED_DEFAULTS.rulePrefix}${rid}`] = o?.text;
    const other = projectId ? s.layeredDefaultsByProject?.[projectId] : s.layeredDefaults;
    Object.assign(out, other ?? {});
    return out;
  }

  private layerSet(projectId?: string): LayerSet {
    return { user: this.ownTexts(), remote: this.deps.remote?.texts(), ...(projectId ? { project: this.ownTexts(projectId) } : {}) };
  }

  on(projectId?: string): boolean { return this.deps.labs.allows(LAYERED_DEFAULTS.labId, { projectId: projectId ?? null }); }

  state(projectId?: string): LayeredDefaultsState {
    const set = this.layerSet(projectId);
    const own = this.ownTexts(projectId);
    const below: LayerSet = projectId ? { user: set.user, remote: set.remote } : { remote: set.remote };
    const items: LayeredItemView[] = this.items.map((i) => {
      const r = resolveItem(i, set);
      const ownText = usableText(own[i.id]);
      return { id: r.id, kind: r.kind, title: r.title, summary: r.summary, text: r.text, defaultText: r.defaultText, source: r.source, layers: r.layers, edited: r.edited, ...(ownText !== undefined ? { ownText } : {}), inheritedText: resolveItem(i, below).text };
    });
    return { on: this.on(projectId), items };
  }

  /** Resolved text for consumers. Rules are left out (the rules pack resolves them itself); other kinds are built-in unless the switch allows overrides. */
  texts(projectId?: string): Record<string, string> {
    const set = this.layerSet(projectId);
    const allowed = this.on(projectId);
    const out: Record<string, string> = {};
    for (const i of this.items) {
      if (ruleIdOf(i.id)) continue;
      out[i.id] = allowed ? resolveItem(i, set).text : i.text;
    }
    return out;
  }

  /** The pack header in force, or undefined when it is the built-in one (the pack then keeps its own constant). */
  headerFor(projectId?: string): string | undefined {
    if (!this.items.some((i) => i.id === HEADER_ID) || !this.on(projectId)) return undefined;
    const t = this.texts(projectId)[HEADER_ID];
    return t !== undefined && t !== this.known(HEADER_ID).text ? t : undefined;
  }

  /** Sets (text) or resets (null, blank or equal to the built-in text) one item in the user layer or a project's layer. */
  set(projectId: string | undefined, id: string, text: string | null): LayeredDefaultsState {
    const item = this.known(id);
    const rid = ruleIdOf(id);
    if (!rid && !this.on(projectId)) throw new Error('Turn on Settings > Chats > Beta features > Layered defaults to change this item.');
    const next = text === null ? undefined : usableText(text);
    const value = next === undefined || next === item.text ? undefined : next;
    const s = this.deps.settings.get();
    if (rid) {
      const by = { ...(s.workingRulesByProject ?? {}) };
      const rec = { ...((projectId ? by[projectId] : s.workingRules) ?? {}) };
      const o = { ...(rec[rid] ?? {}) };
      if (value === undefined) delete o.text; else o.text = value;
      if (o.on === undefined && o.text === undefined) delete rec[rid]; else rec[rid] = o;
      if (!projectId) this.deps.settings.set({ workingRules: rec });
      else {
        if (Object.keys(rec).length === 0) delete by[projectId]; else by[projectId] = rec;
        this.deps.settings.set({ workingRulesByProject: by });
      }
    } else if (!projectId) {
      const rec = { ...(s.layeredDefaults ?? {}) };
      if (value === undefined) delete rec[id]; else rec[id] = value;
      this.deps.settings.set({ layeredDefaults: rec });
    } else {
      const by = { ...(s.layeredDefaultsByProject ?? {}) };
      const rec = { ...(by[projectId] ?? {}) };
      if (value === undefined) delete rec[id]; else rec[id] = value;
      if (Object.keys(rec).length === 0) delete by[projectId]; else by[projectId] = rec;
      this.deps.settings.set({ layeredDefaultsByProject: by });
    }
    return this.state(projectId);
  }
}
