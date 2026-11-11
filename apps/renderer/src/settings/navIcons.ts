import { Activity, ArrowUpRight, Bell, FlaskConical, HardDrive, Info, Keyboard, ListChecks, Palette, Plug, ShieldCheck, SlidersHorizontal, Smartphone, UserRound, type LucideIcon } from 'lucide-react';

/** `SETTINGS_NAV` names its icons; the renderer draws them. */
export const NAV_ICONS: Readonly<Record<string, LucideIcon>> = { SlidersHorizontal, Bell, Palette, Keyboard, UserRound, Plug, Smartphone, ListChecks, ShieldCheck, HardDrive, FlaskConical, Activity, Info, ArrowUpRight };
export const navIcon = (name: string): LucideIcon => NAV_ICONS[name] ?? SlidersHorizontal;
