import { Activity, ArrowUpRight, Bell, Cpu, FlaskConical, Gauge, HardDrive, Info, Keyboard, ListChecks, MessageSquare, Mic, Palette, Plug, ShieldCheck, SlidersHorizontal, Smartphone, UserRound, type LucideIcon } from 'lucide-react';

/** `SETTINGS_NAV` names its icons; the renderer draws them. */
export const NAV_ICONS: Readonly<Record<string, LucideIcon>> = { SlidersHorizontal, Bell, Palette, Keyboard, UserRound, Plug, Smartphone, ListChecks, ShieldCheck, HardDrive, FlaskConical, Activity, Info, ArrowUpRight, MessageSquare, Mic, Gauge, Cpu };
export const navIcon = (name: string): LucideIcon => NAV_ICONS[name] ?? SlidersHorizontal;
