import type { Rect } from './bounds';

export interface SavedWindow {
  id: string;
  bounds: Rect;
  projectIds: string[];
  activeProjectId: string | null;
  layout: unknown;
}
