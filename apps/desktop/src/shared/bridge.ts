export type Unsubscribe = () => void;
export interface Point { x: number; y: number }
export interface PanelRect { x: number; y: number; width: number; height: number }
export interface WindowState { id: string; projectIds: string[]; activeProjectId: string | null; layout: unknown }
export interface WindowPatch { projectIds?: string[]; activeProjectId?: string | null; layout?: unknown }
export type MoveOutcome = { ok: true; windowId: string } | { ok: false; reason: string };
