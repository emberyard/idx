import type { PanelTab } from '../host/rpc';

/**
 * ticket 1930: Changes, Reports and Opened are views inside Files, not panels of their own. The old pane names are still what keys, ⌘K and
 * saved layouts ask for; here each becomes the Files pane on its view. Nothing saved is dropped. Pure functions only.
 */
export const FILES_VIEWS = ['files', 'changes', 'reports', 'opened'] as const;
export type FilesViewName = (typeof FILES_VIEWS)[number];

/** The old pane name of each view: its label, its pop out and its key are still kept under it. */
export const TAB_OF_VIEW = { files: 'files', changes: 'diff', reports: 'reports', opened: 'details' } as const satisfies Record<FilesViewName, PanelTab>;

/** The view a pane name stands for; null for Files itself (the view stays as it was) and for the other panes. */
export const viewOfTab = (t: PanelTab): FilesViewName | null => (t === 'diff' ? 'changes' : t === 'reports' ? 'reports' : t === 'details' ? 'opened' : null);

/** The pane that shows what `t` asks for (ticket 1948: a saved Agents pane is Details, where Helpers is). */
export const paneOfTab = (t: PanelTab): PanelTab => (viewOfTab(t) ? 'files' : t === 'agents' ? 'info' : t);

/** The view a layout saved by an earlier version had open: Changes before Reports before the tree before Opened (which may be empty by now). */
export function viewInSavedLayout(raw: unknown): FilesViewName | null {
  const columns = (raw as { columns?: unknown } | null)?.columns;
  if (!Array.isArray(columns)) return null;
  const tabs = new Set(columns.flatMap((c: { stacks?: unknown }) => (Array.isArray(c?.stacks) ? c.stacks : [])).flatMap((s: { tabs?: unknown }) => (Array.isArray(s?.tabs) ? s.tabs : [])));
  return tabs.has('diff') ? 'changes' : tabs.has('reports') ? 'reports' : tabs.has('files') ? null : tabs.has('details') ? 'opened' : null;
}
