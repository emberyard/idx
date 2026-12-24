import { create } from 'zustand';

/**
 * Ticket 1899: whether alerts work on this iPhone, for Settings. Kept apart from `push.ts` so a screen can read it without loading the
 * native alerts module. `checking` = not known (the Mac has not answered yet, or this is not an iPhone).
 */
export type AlertSetup = 'checking' | 'oldMac' | 'noKey' | 'ask' | 'blocked' | 'on' | 'failed';
export const useAlertSetup = create<{ setup: AlertSetup }>(() => ({ setup: 'checking' }));

let turnOn: () => void = () => undefined;
export function bindTurnOnAlerts(fn: () => void): void { turnOn = fn; }
/** The person pressed "Turn on alerts": the iPhone may ask now. */
export function turnOnAlerts(): void { turnOn(); }
