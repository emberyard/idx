import { create } from 'zustand';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { limitPercentText, limitView, type LimitBar } from '@idx/protocol/limit-view';
import { phoneBar } from '@idx/phone-core';
import { PHONE_COMPAT, legacyFeatures } from '@idx/protocol/config-compat';
import { phoneLabFromSnapshot } from '@idx/protocol/config-phone-v2';
import type { AccountUsage, ChatResult, ModelInfo, Profile } from '@idx/protocol/schemas';
import type { Connection } from './connection';

/**
 * IDX-746 P7: state and pure helpers behind Labs ▸ Phone: new screens. Everything here is read-only against the Mac: the switch itself
 * (`labs.get`), each account's last reported usage, the Mac's version and the models an account offers. A current Mac omits the
 * finished row, which means On. An older Mac that still says Off or Limited, or that has no `labs.get`, keeps the v1 screens.
 */
const V = PHONE_REMOTE.v2;

export type ThemeChoice = 'system' | 'light' | 'dark';
export interface HostInfo { version: string; protocol: number }
export interface V2State {
  /** The Labs switch is On on the Mac (Limited counts as Off: it is per project, which a phone screen is not). */
  on: boolean;
  /** IDX-922: the Mac has answered (or failed to answer) `labs.get` this visit; until then the phone does not hide Usage and Settings. */
  checked: boolean;
  usage: AccountUsage[] | null;
  usageAt: number | null;
  host: HostInfo | null;
  /** The paired Mac lists session.quickStart. Null until the Mac has answered. */
  quickStart: boolean | null;
  /** IDX-1247: the paired Mac lists voice.transcribe (voice notes turned into text on the Mac). Null until the Mac has answered. */
  voice: boolean | null;
  /** IDX-1592: the paired Mac lists session.setPinned (the chat menu's Rename, Pin and Bring back). Null until the Mac has answered. */
  menu: boolean | null;
  /** IDX-1689: the paired Mac lists session.setModel (change the model of a started chat). Null until the Mac has answered. */
  modelPick: boolean | null;
  models: Record<string, { models: ModelInfo[]; loading: boolean } | undefined>;
  theme: ThemeChoice;
}

export const useV2 = create<V2State>(() => ({ on: false, checked: false, usage: null, usageAt: null, host: null, quickStart: null, voice: null, menu: null, modelPick: null, models: {}, theme: readTheme() }));

export function readTheme(): ThemeChoice {
  try {
    const v = window.localStorage.getItem(V.settings.themeKey);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch { return 'system'; }
}

/** System default = no `data-theme`, so the tokens follow the phone's own setting. */
export function applyTheme(t: ThemeChoice): void {
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

export function setTheme(t: ThemeChoice): void {
  try { if (t === 'system') window.localStorage.removeItem(V.settings.themeKey); else window.localStorage.setItem(V.settings.themeKey, t); } catch { /* private mode: it still applies for this visit */ }
  applyTheme(t);
  useV2.setState({ theme: t });
}

export async function loadV2(conn: Connection): Promise<void> {
  const labs = await conn.call('labs.get', {}).catch(() => null);
  // An older Mac, or any odd answer, reads Off: this load never throws into Home. A snapshot that omits the finished row is On.
  const features = Array.isArray(labs?.features) ? labs.features : null;
  useV2.setState({ on: phoneLabFromSnapshot(features, V.labId, { limited: 'off' }), checked: true });
  const said = await conn.call('host.hello', { client: 'web', protocol: { ...PHONE_COMPAT.protocol }, features: [] }).catch(() => null);
  // Any odd answer reads as an older Mac.
  const hello = said && typeof said.hostVersion === 'string' && Array.isArray(said.methods) && said.protocol && typeof said.protocol.current === 'number' ? said : null;
  const legacy = hello ? null : await conn.call('host.version', {}).catch(() => null);
  const version = hello ? hello.hostVersion : legacy ? legacy.version : null;
  const protocol = hello ? hello.protocol.current : legacy ? legacy.protocol : null;
  const quickStart = hello ? hello.methods.includes('session.quickStart') : version ? legacyFeatures(version).includes('quick.chat') : false;
  const voice = hello ? hello.methods.includes('voice.transcribe') : version ? legacyFeatures(version).includes('voice.notes') : false;
  const menu = hello ? hello.methods.includes('session.setPinned') : version ? legacyFeatures(version).includes('chat.menu') : false;
  const modelPick = hello ? hello.methods.includes('session.setModel') : version ? legacyFeatures(version).includes('chat.model') : false;
  useV2.setState({ quickStart, voice, menu, modelPick, ...(version && protocol !== null ? { host: { version, protocol } } : {}) });
}

export async function loadUsage(conn: Connection): Promise<void> {
  // A Mac that cannot answer leaves the list empty: every account then reads "Unknown", never 0%.
  const usage = await conn.call('account.usage', {}).catch(() => null);
  useV2.setState((s) => ({ usage: usage ?? s.usage ?? [], usageAt: usage ? Date.now() : s.usageAt }));
}

export async function loadModels(conn: Connection, profileId: string): Promise<void> {
  if (useV2.getState().models[profileId]) return;
  useV2.setState((s) => ({ models: { ...s.models, [profileId]: { models: [], loading: true } } }));
  const got = await conn.call('account.models', { id: profileId }).catch(() => null);
  useV2.setState((s) => ({ models: { ...s.models, [profileId]: { models: got?.models ?? [], loading: false } } }));
}

// ---- Usage ---------------------------------------------------------------------------------------------------------------------

export interface UsageMeter {
  id: string;
  /** The desktop's name for the window ("This week", "5-hour window"). */
  label: string;
  /** Share used, whole points (only windows with a figure become meters). */
  percent: number;
  resetsAt: number | undefined;
  /** "Resets in 45 min" / "Resets Fri 03:30" (the desktop's one form); undefined when unknown or past. */
  reset: string | undefined;
  /** "as of 12 min ago" when the figure is older than the desktop's staleness line. */
  age: string | undefined;
  /** A standing `rejected` verdict (never a percentage alone). */
  reached: boolean;
  warn: boolean;
  /** IDX-1534: the one bar rule (fill = share left, state, figure, word). */
  bar: LimitBar;
}
export interface UsageRow { profile: Profile; kind: 'meters' | 'unknown' | 'billed'; meters: UsageMeter[]; asOf: number | undefined }

/**
 * One row per account the phone can name, through the desktop's one limit view (IDX-1523, IDX-1529): its names, its "reached" rule (a
 * standing rejected verdict, never 100% alone), its hidden windows, its reset form and each figure's own age. A window past its reset
 * shows nothing; an account with nothing reported is "Unknown", never 0%; a key-billed account is listed apart.
 */
export function usageRows(profiles: readonly Profile[], usage: readonly AccountUsage[], now: number): UsageRow[] {
  const byId = new Map(usage.map((u) => [u.accountId, u]));
  // IDX-1529: an agent switched off or not on this Mac (IDX-1384, IDX-1387) is left out, as on every other phone list.
  return profiles.filter((p) => !String(p.kind ?? '').startsWith('antigravity') && p.available !== false).map((p): UsageRow => {
    if (p.metered) return { profile: p, kind: 'billed', meters: [], asOf: undefined };
    const u = byId.get(p.id);
    const view = limitView(u, now);
    const meters = view.windows.filter((w) => w.used !== undefined).map((w): UsageMeter => ({
      id: w.id, label: w.name, percent: w.used!, resetsAt: w.resetsAt, reset: w.reset ? LIMIT_VIEW.copy.resets(w.reset) : undefined,
      age: w.age, reached: w.reached, warn: w.state === 'near', bar: phoneBar(w),
    })).sort((a, b) => b.percent - a.percent);
    return { profile: p, kind: meters.length > 0 ? 'meters' : 'unknown', meters, asOf: u?.updatedAt };
  });
}

/** The one-line glance on the phone's Home: the fullest window across accounts, or null when nothing was reported. */
export function usageGlanceLine(rows: readonly UsageRow[]): string | null {
  let best: { name: string; m: UsageMeter } | null = null;
  for (const r of rows) for (const m of r.meters) if (!best || m.percent > best.m.percent) best = { name: r.profile.label, m };
  return best ? V.usage.glance(`${best.name} · ${best.m.label}`, limitPercentText(best.m.percent)) : null;
}

// ---- Result --------------------------------------------------------------------------------------------------------------------

export type NextAction = { kind: 'reply'; question: string } | { kind: 'review' } | { kind: 'failed' } | { kind: 'done' };

/** The one next action the bottom bar offers: answer its question; else look through the changes; else nothing. */
export function nextAction(r: Pick<ChatResult, 'files' | 'summaryId' | 'detail' | 'outcome'>): NextAction {
  // IDX-922: a turn that stopped with an error asks how to go on, never "answer its question" (its last sentence is not a question to you).
  if (r.outcome === 'failed') return { kind: 'failed' };
  if (r.detail?.question) return { kind: 'reply', question: r.detail.question };
  if (r.outcome === 'done' && r.files.count > 0 && r.files.diff && r.summaryId) return { kind: 'review' };
  return { kind: 'done' };
}
