import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';

/**
 * One rule for naming the runs of a try, in the sidebar and on the try page: a run is named by its agent, and numbered only
 * when the same name appears more than once ("Claude · 1", "Claude · 2"). Different agents keep the plain name.
 * Returns, per name, its number or null.
 */
export function laneNumbers(names: readonly string[]): (number | null)[] {
  const total = new Map<string, number>();
  for (const name of names) total.set(name, (total.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    if ((total.get(name) ?? 0) < 2) return null;
    const k = (seen.get(name) ?? 0) + 1;
    seen.set(name, k);
    return k;
  });
}

/** The same rule as whole names. */
export function numberedNames(names: readonly string[]): string[] {
  const numbers = laneNumbers(names);
  return names.map((name, i) => (numbers[i] ? TRY_N_WAYS.copy.laneNumbered(name, numbers[i]!) : name));
}
