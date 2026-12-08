import { USAGE_TIMELINE } from '#config';
import { labs } from '../store/labs';

/**
 * ticket 540: the one way the window says "this feature was used". A name and a kind, never what was typed. Counted only while
 * Settings > Data and about > Labs > Usage timeline is on (the host drops a registry id otherwise, this check just spares the call). Fire and forget:
 * a failed call is dropped, it never reaches the person.
 */
export type FeatureKind = 'open' | 'switch' | 'terminal' | 'search';
type Sink = (kind: FeatureKind, featureId: string, ctx: { projectId?: string | undefined }) => void;

let sink: Sink | null = null;
const lastAt = new Map<string, number>();

export function setFeatureSink(fn: Sink | null): void { sink = fn; }

export function noteFeature(featureId: string, kind: FeatureKind = 'open', ctx: { projectId?: string | undefined } = {}, now: number = Date.now()): void {
  if (!sink || !labs.allows(USAGE_TIMELINE.labId)) return;
  const prev = lastAt.get(featureId);
  if (prev !== undefined && now - prev < USAGE_TIMELINE.dedupeMs) return;
  lastAt.set(featureId, now);
  try { sink(kind, featureId, ctx); } catch { /* a convenience, never a failure */ }
}
