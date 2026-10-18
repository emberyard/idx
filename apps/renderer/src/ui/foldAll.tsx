import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { foldMemory } from '../store/foldMemory';
import { Button, IconButton } from './Button';
import type { FoldMemory } from './Fold';
import { Tooltip } from './Tooltip';

/**
 * ticket 250/251: Expand all / Collapse all for a list of folds, on the same primitive. Two homes for the state:
 * a remembered scope (Files tree and Diff, per project) or plain local state (Settings lists, forgotten with the page).
 */

/** The user's remembered folds of a scope, re-read when any changes (a stable object until then). */
export function useScopeFolds(scope: string): Readonly<Record<string, boolean>> {
  return useSyncExternalStore((fn) => foldMemory.subscribe(scope, fn), () => foldMemory.all(scope));
}

/** Expand/Collapse for ids in a remembered scope. `defaultOpen` is what an untouched fold does (a Diff file starts open, a folder closed). */
export function useScopeFoldAll(scope: string, ids: readonly string[], defaultOpen: boolean) {
  const mine = useScopeFolds(scope);
  const allOpen = ids.length > 0 && ids.every((id) => mine[id] ?? defaultOpen);
  const set = useCallback((open: boolean) => foldMemory.setMany(scope, ids, open), [scope, ids]);
  return { allOpen, expandAll: () => set(true), collapseAll: () => set(false), toggle: () => set(!allOpen) };
}

/** Folds whose state the parent keeps (Settings lists): `memoryFor(id)` plugs into `useFold`/`Fold` as `memory`. */
export function useFoldGroup(defaultOpen = false) {
  const [state, setState] = useState<Readonly<Record<string, boolean>>>({});
  const memoryFor = useCallback((id: string): FoldMemory => ({
    value: state[id],
    set: (open) => setState((s) => ({ ...s, [id]: open })),
  }), [state]);
  const api = useMemo(() => ({
    memoryFor,
    allOpen: (ids: readonly string[]) => ids.length > 0 && ids.every((id) => state[id] ?? defaultOpen),
    setAll: (ids: readonly string[], open: boolean) => setState((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, open])) })),
  }), [memoryFor, state, defaultOpen]);
  return api;
}

/** The icon toggle (Files, Diff): the chevrons-in/out icon, a tooltip that names what the press does. */
export function FoldAllIconButton({ allOpen, onToggle, expandLabel, collapseLabel, disabled = false }:
  { allOpen: boolean; onToggle: () => void; expandLabel: string; collapseLabel: string; disabled?: boolean }) {
  const label = allOpen ? collapseLabel : expandLabel;
  return (
    <Tooltip label={label} side="bottom">
      <IconButton label={label} size="xs" variant="ghost-muted" disabled={disabled} data-fold-all={allOpen ? 'collapse' : 'expand'} onClick={onToggle}>
        {allOpen ? <ChevronsDownUp /> : <ChevronsUpDown />}
      </IconButton>
    </Tooltip>
  );
}

/** The text toggle above a Settings list (Recent errors, Licences). */
export function FoldAllTextButton({ allOpen, onToggle, expandLabel, collapseLabel }: { allOpen: boolean; onToggle: () => void; expandLabel: string; collapseLabel: string }) {
  return <Button size="sm" variant="ghost" data-fold-all={allOpen ? 'collapse' : 'expand'} onClick={onToggle}>{allOpen ? collapseLabel : expandLabel}</Button>;
}
