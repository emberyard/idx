// Types for picker-dom.mjs, so a renderer test can run the same page functions on the real picker.
export interface TrayGroup { label: string; accounts: string[]; inUse: boolean; firstSelected: boolean; rows: string[] }
export function trayGroups(inUseLabel: string): TrayGroup[];
export function agentMark(agent: string): { pressed: boolean; limit: string | null; label: string } | null;
export function showAgent(agent: string): boolean;
export function pickInTray(re: string | null, account?: { id: string; agent: string } | null): boolean;
export function closeTray(): boolean;
/** Ticket 1402: one account of the open tray's account row. */
export interface AccountRowItem { id: string; name: string; limit: string; hot: boolean; pressed: boolean; inUse: boolean }
export function accountRow(): AccountRowItem[];
