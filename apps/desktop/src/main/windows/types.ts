export interface SavedWindow {
  id: string;
  bounds: { x: number; y: number; width: number; height: number };
  projectIds: string[];
  activeProjectId: string | null;
  layout: unknown;
}
