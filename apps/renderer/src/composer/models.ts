import { MODELS } from '#config';
import type { ModelInfo } from '../host/rpc';

/**
 * Model catalogue shaping. Everything derives from the list the CLI reports at runtime
 * (`supportedModels()`, cached by the host). No model id, family name or version is written here:
 * a "family" is whatever an id looks like with its trailing version numbers removed.
 */

export interface ModelGroups {
  /** The CLI's own default row, shown first as "Recommended". */
  default?: ModelInfo;
  /** The newest model of each family, in the CLI's order. */
  latest: ModelInfo[];
  /** Everything else, by family label, newest first. Unversioned ids land in `OTHER_GROUP`. */
  more: Record<string, ModelInfo[]>;
}

export const OTHER_GROUP = 'Other';

interface Parsed { family: string; version: number[] | null }

const idOf = (m: ModelInfo): string => m.resolvedModel ?? m.value;

/** `x-y-5-5` → family `x-y`, version [5, 5]. A trailing 8-digit date stamp and `[...]` tags are ignored. */
export function parseModelId(id: string): Parsed {
  const clean = id.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  const m = /^(.*?[a-z][a-z0-9]*?)((?:[-.]\d+)+)$/.exec(clean);
  if (!m || m[1] === undefined || m[2] === undefined) return { family: clean, version: null };
  return { family: m[1], version: m[2].slice(1).split(/[-.]/).map(Number) };
}

function compareVersions(a: number[] | null, b: number[] | null): number {
  if (!a || !b) return 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** "Name 5.5" → "Name"; falls back to the id's family. */
function familyLabel(m: ModelInfo, family: string): string {
  const stripped = m.displayName.replace(/\s*[\d.]+\s*$/, '').trim();
  return stripped.length > 0 ? stripped : family;
}

export const isDefaultModel = (m: ModelInfo): boolean => m.isDefault === true || m.value === MODELS.defaultAlias;

export function groupModels(models: readonly ModelInfo[]): ModelGroups {
  const def = models.find(isDefaultModel);
  const rest = models.filter((m) => m !== def);
  // Stable sort keeps CLI order for equal or unparseable versions.
  const families = new Map<string, { label: string; items: ModelInfo[] }>();
  const other: ModelInfo[] = [];
  for (const m of rest) {
    const p = parseModelId(idOf(m));
    if (p.version === null) { other.push(m); continue; }
    const f = families.get(p.family) ?? { label: familyLabel(m, p.family), items: [] };
    f.items.push(m);
    families.set(p.family, f);
  }
  const latest: ModelInfo[] = [];
  const more: Record<string, ModelInfo[]> = {};
  for (const f of families.values()) {
    const sorted = [...f.items].sort((a, b) => compareVersions(parseModelId(idOf(a)).version, parseModelId(idOf(b)).version));
    const [newest, ...older] = sorted;
    if (newest) latest.push(newest);
    if (older.length > 0) more[f.label] = [...(more[f.label] ?? []), ...older];
  }
  if (other.length > 0) more[OTHER_GROUP] = other;
  latest.sort((a, b) => rest.indexOf(a) - rest.indexOf(b));
  return { ...(def ? { default: def } : {}), latest, more };
}

/** The real name behind the default row: the explicit row it resolves to, else its description. */
function defaultName(models: readonly ModelInfo[]): string | null {
  const def = models.find(isDefaultModel);
  if (!def) return null;
  const twin = def.resolvedModel ? models.find((m) => m !== def && m.resolvedModel === def.resolvedModel) : undefined;
  return twin?.displayName ?? (def.description || def.displayName);
}

/**
 * Display name of the model a session actually uses. `undefined`/the default alias → the CLI's
 * default (named from the list); an unknown cache → `MODELS.unknownLabel`; never a typed-in id.
 */
export function modelLabel(model: string | null | undefined, models: readonly ModelInfo[]): string {
  if (!model || model === MODELS.defaultAlias) return defaultName(models) ?? MODELS.unknownLabel;
  const hit = models.find((m) => m.value === model) ?? models.find((m) => !isDefaultModel(m) && m.resolvedModel === model);
  return hit?.displayName ?? model;
}
