import { CHAT_OPTIONS } from '#config';
import type { EffortId, ModelInfo } from '../host/rpc';
import { usePrefs, type GrokPin } from '../theme/prefs';

/*
 * ticket 499: what a new Grok chat starts on. Settings holds the default (`grokStart`), a project can pin its own (`grokStartByProject`);
 * a pin beats the project's last pick, which beats Settings (composer/modelPrefs.ts, composer/chatOptionsPrefs.ts). The choices offered
 * are the model list Grok reported on its last run: the app never starts Grok just to ask.
 */

/** The last Grok model list seen in this window (the project menu is built outside React and reads it here). */
let known: readonly ModelInfo[] = [];
export function rememberGrokModels(list: readonly ModelInfo[]): void { if (list.length > 0) known = list; }
export const knownGrokModels = (): readonly ModelInfo[] => known;

/** The effort levels to offer for a model id (or, with none picked, every level any listed model advertises), in the app's order. */
export function grokEffortChoices(models: readonly ModelInfo[], modelId: string | null | undefined): typeof CHAT_OPTIONS.effortLevels {
  const picked = modelId ? models.find((m) => m.value === modelId) : undefined;
  const sources = picked ? [picked] : models;
  const ids = new Set<EffortId>(sources.flatMap((m) => (m.supportsEffort === true ? m.effortLevels ?? [] : [])));
  return CHAT_OPTIONS.effortLevels.filter((l) => ids.has(l.id));
}

/** Pin (or, with `null`, clear) one part of a project's Grok start. */
export function setProjectGrokPin(projectId: string, change: { model?: string | null; effort?: EffortId | null }): void {
  const prefs = usePrefs.getState();
  const { [projectId]: old, ...rest } = prefs.grokStartByProject;
  const next: GrokPin = { ...(old ?? {}) };
  if (change.model !== undefined) { if (change.model === null) delete next.model; else next.model = change.model; }
  if (change.effort !== undefined) { if (change.effort === null) delete next.effort; else next.effort = change.effort; }
  prefs.update({ grokStartByProject: Object.keys(next).length > 0 ? { ...rest, [projectId]: next } : rest });
}
