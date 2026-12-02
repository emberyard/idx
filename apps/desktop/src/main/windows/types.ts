import type { Rect } from './bounds';

/** IDX-7: a project window (strip, sidebar, panel) or a view window (one popped-out view, slim chrome). */
export type WindowKind = 'project' | 'view';

export interface SavedWindow {
  id: string;
  /** Absent = 'project' (every record saved before IDX-7). A view window has no projects: its views say what it shows. */
  kind?: WindowKind;
  bounds: Rect;
  projectIds: string[];
  activeProjectId: string | null;
  layout: unknown;
  /** IDX-576: attached to a save so the host echo can be dropped when it is older than a later change. Not restored from disk. */
  seq?: number;
  rev?: number;
}

export const isViewWindow = (w: Pick<SavedWindow, 'kind'> | undefined): boolean => w?.kind === 'view';

/** IDX-7: what the desktop needs of a host view row (protocol `View`). */
export type ViewKind = 'session' | 'terminal' | 'diff' | 'file' | 'browser';
export interface ViewRef { sessionId?: string | undefined; terminalId?: string | undefined; launch?: unknown; path?: string | undefined; tabId?: string | undefined; master?: 'project' | 'app' | undefined }
export interface ViewSpec { kind: ViewKind; projectId: string; ref: ViewRef }
export interface ViewRecord extends ViewSpec { id: string; windowId: string; homeWindowId: string | null }
