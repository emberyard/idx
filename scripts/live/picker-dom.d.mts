// Types for picker-dom.mjs, so a renderer test can run the same page functions on the real picker.
export interface TrayGroup { label: string; accounts: string[]; inUse: boolean; firstSelected: boolean; rows: string[] }
export function trayGroups(inUseLabel: string): TrayGroup[];
export function agentMark(agent: string): { pressed: boolean; limit: string | null; label: string; agent?: string | null } | null;
export function showAgent(agent: string): boolean;
export function pickInTray(re: string | null, account?: { id: string; agent: string } | null): boolean;
export function closeTray(): boolean;
/** Ticket 1573: one account of the open account menu. */
export interface AccountRowItem { id: string; name: string; limit: string; hot: boolean; pressed: boolean; inUse: boolean }
export function accountRow(): AccountRowItem[];
/** Ticket 1573: the open tray's effort panel (for the highlighted model); null while the tray is closed. */
export interface EffortRowState { none: boolean; levels: string[]; current: string | null; canReset: boolean }
export function effortRow(): EffortRowState | null;
export function pickEffort(level: string): boolean;
