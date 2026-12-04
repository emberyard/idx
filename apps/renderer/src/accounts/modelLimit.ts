import { ACCOUNTS, modelScopeKey, modelScopeOf } from '#config';
import type { AccountUsage, ModelInfo } from '../host/rpc';
import { buildModelMenu } from '../composer/models';
import { isReached } from './meta';

/**
 * ticket 1661: which models of an account are at a cap right now, so "Continue on <model>" offers only models that still answer.
 * `whole` = a window that binds every model is reached (nothing to continue on: the account itself is capped). `scopes` = the family words
 * ("fable", "opus") of the per-model windows that are reached, plus the model the chat's own limit sentence named.
 */
export function cappedScopes(u: AccountUsage | undefined, now: number, named?: string): { whole: boolean; scopes: string[] } {
  const scopes = new Set<string>();
  let whole = false;
  for (const w of u?.windows ?? []) {
    const scope = modelScopeOf(w.id);
    if (scope === undefined) {
      if (!ACCOUNTS.usage.infoOnly.includes(w.id) && isReached(w, now)) whole = true;
    } else if (isReached(w, now, scope)) scopes.add(modelScopeKey(scope));
  }
  if (named) scopes.add(modelScopeKey(named));
  return { whole, scopes: [...scopes] };
}

export interface ContinueTarget { value: string; label: string }

/**
 * The same account's other models, in the picker's own order (the CLI's list, never typed here), without the Default row (it may resolve to
 * the capped model) and without any model at a cap. Empty when the whole account is capped.
 */
export function continueTargets(models: readonly ModelInfo[], capped: { whole: boolean; scopes: readonly string[] }): ContinueTarget[] {
  if (capped.whole || capped.scopes.length === 0) return [];
  return buildModelMenu(models, 'claude', [], []).rows
    .filter((r) => {
      const hay = `${r.value} ${r.label} ${r.familyId ?? ''}`.toLowerCase();
      return !capped.scopes.some((s) => hay.includes(s));
    })
    .map((r) => ({ value: r.value, label: r.label }));
}
