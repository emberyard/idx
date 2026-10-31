import { LAYERED_DEFAULTS, type LayeredItem } from './config-layered-defaults.js';

/** IDX-509: layer names, highest first. */
export type LayerId = (typeof LAYERED_DEFAULTS.layers)[number];
export type LayerTexts = Readonly<Record<string, string | undefined>>;

/** What each writable or pluggable layer holds for one scope: item id -> text. Absent layer = no opinion. */
export interface LayerSet {
  project?: LayerTexts | undefined;
  user?: LayerTexts | undefined;
  /** Reserved: a signed bundle would fill this. Nothing does today. */
  remote?: LayerTexts | undefined;
}

/** The slot a future remote source plugs into. It only reads; it never writes to the local layers. */
export interface RemoteLayerSource { texts(): LayerTexts | undefined }

export interface ResolvedItem {
  id: string;
  kind: LayeredItem['kind'];
  title: string;
  summary: string;
  /** The text in force. */
  text: string;
  defaultText: string;
  /** The highest layer that said anything. */
  source: LayerId;
  /** Every layer that has its own text, highest first (built-in always last). */
  layers: LayerId[];
  edited: boolean;
}

/** A blank or whitespace-only text means "no opinion". Cut at the cap. */
export const usableText = (t: string | undefined): string | undefined => {
  const v = t?.trim();
  return v ? v.slice(0, LAYERED_DEFAULTS.textMaxChars) : undefined;
};

/** project > user > remote > built-in, for one item. */
export function resolveItem(item: LayeredItem, set: LayerSet = {}): ResolvedItem {
  const found: { layer: LayerId; text: string }[] = [];
  for (const layer of LAYERED_DEFAULTS.layers) {
    if (layer === 'built-in') { found.push({ layer, text: item.text }); continue; }
    const t = usableText(set[layer]?.[item.id]);
    if (t !== undefined) found.push({ layer, text: t });
  }
  const top = found[0]!;
  return { id: item.id, kind: item.kind, title: item.title, summary: item.summary, text: top.text, defaultText: item.text, source: top.layer, layers: found.map((f) => f.layer), edited: top.text !== item.text };
}

export function resolveAll(set: LayerSet = {}, items: readonly LayeredItem[] = LAYERED_DEFAULTS.items): ResolvedItem[] {
  return items.map((i) => resolveItem(i, set));
}

/** The text in force for one id, or undefined for an unknown id. */
export function textFor(id: string, set: LayerSet = {}, items: readonly LayeredItem[] = LAYERED_DEFAULTS.items): string | undefined {
  const item = items.find((i) => i.id === id);
  return item ? resolveItem(item, set).text : undefined;
}

export interface DiffLine { op: 'same' | 'add' | 'remove'; text: string }

/** Line diff of `from` (the default) to `to` (the text in force): longest common subsequence, so moved text shows as remove + add. */
export function diffLines(from: string, to: string): DiffLine[] {
  const a = from.split('\n');
  const b = to.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: 'same', text: a[i]! }); i++; j++; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ op: 'remove', text: a[i++]! });
    else out.push({ op: 'add', text: b[j++]! });
  }
  while (i < n) out.push({ op: 'remove', text: a[i++]! });
  while (j < m) out.push({ op: 'add', text: b[j++]! });
  return out;
}
