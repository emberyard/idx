import { usePrefs } from '../theme/prefs';
import type { ModelMenu } from './models';
import { isAutoChoice } from './models';

/**
 * ticket 472: a Cursor model that bills per token asks once per project (stored as the `billedModelsConfirmed` pref).
 * Included models and Auto never ask: Auto only ever resolves to an included model (`cursorAutoTarget`, ticket 470).
 * On Home there is no project to remember it in, so the answer lasts for this window only.
 */
const homeAnswers = new Set<string>();

/** True when picking `value` in this menu is a billed Cursor model. An id the list does not know counts as billed (never presented as free). */
export function isBilledModel(menu: Pick<ModelMenu, 'provider' | 'auto' | 'rows'>, value: string | null): boolean {
  if (menu.provider !== 'cursor' || value === null || isAutoChoice(value, menu as ModelMenu)) return false;
  const row = menu.rows.find((r) => r.value === value);
  return row ? row.billing !== 'included' : true;
}

export function billedModelConfirmed(projectId: string | null, value: string): boolean {
  return projectId === null ? homeAnswers.has(value) : usePrefs.getState().billedModelsConfirmed[projectId] === true;
}

export function confirmBilledModel(projectId: string | null, value: string): void {
  if (projectId === null) { homeAnswers.add(value); return; }
  const prefs = usePrefs.getState();
  if (!prefs.billedModelsConfirmed[projectId]) prefs.update({ billedModelsConfirmed: { ...prefs.billedModelsConfirmed, [projectId]: true } });
}

/** The model needs the confirm now: it is billed and this project has not said yes. */
export const needsBilledConfirm = (menu: Pick<ModelMenu, 'provider' | 'auto' | 'rows'>, value: string | null, projectId: string | null): boolean =>
  value !== null && isBilledModel(menu, value) && !billedModelConfirmed(projectId, value);
