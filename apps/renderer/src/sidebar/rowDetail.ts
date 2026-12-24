import { CHAT_PILL, GLOSSARY, MODELS, type PermissionModeId, permissionModeInfo, permissionModeDescription } from '#config';
import { BYPASS_HELD, type SettableHeld } from '@idx/protocol/config-bypass';
import { skipLead } from '@idx/protocol/config-chatstd';
import type { Message, ModelInfo, Permission, Session } from '../host/rpc';
import { isUnresolvedModelId, modelLabel } from '../composer/models';
import { isLimitText, limitTextReset } from '../accounts/limitText';
import { whenText } from '../accounts/meta';

export interface RowDetailContext {
  /** The host's cached model list (runtime, never hardcoded). */
  models: readonly ModelInfo[];
  /** The model a new session here would preselect (project pick, else last used anywhere), if any. */
  projectModel: string | null;
  /** The session profile's own model, if it sets one. */
  profileModel: string | null;
}

export interface RowPart {
  text: string;
  /** Danger styling (a mode that runs tools without approval). */
  danger: boolean;
  /** What the part is, in words, for the row's tooltip ("Permission mode: Auto. A classifier ..."). */
  hint?: string;
}

/**
 * The facts of a sidebar chat row that differ from the defaults, in words, in the order model · provider ("Fam B 4.6", "Gemini";
 * ticket 230). The permission mode is not one of them: it is the one mode badge (modeBadge, ticket 382). Empty = nothing to say.
 */
export function rowDetail(session: Session, ctx: RowDetailContext): RowPart[] {
  const out: RowPart[] = [];
  // Strict precedence, as a new session resolves it: the preselected model (project pick, else last used
  // anywhere), else the profile's model, else the CLI default. A session without a model runs the profile's model, else the CLI default.
  const expected = ctx.projectModel ?? ctx.profileModel ?? MODELS.defaultAlias;
  const effective = session.model ?? ctx.profileModel ?? MODELS.defaultAlias;
  const label = modelLabel(effective, ctx.models);
  // ticket 610: a raw id ('grok-4.7-build-fast') is never row text. Until the list names it the row says nothing about the model, so the line does not change when the list arrives.
  if (!isUnresolvedModelId(effective, ctx.models) && label !== MODELS.unknownLabel && label !== modelLabel(expected, ctx.models)) out.push({ text: label, danger: false });
  // ticket 474: the five CLIs are named by the CliMark after the title (tooltip and accessible name), no longer repeated in this line.
  // A plain terminal (`shell`) is not one of them, so it keeps its word.
  if (session.kind === 'shell') out.push({ text: 'Terminal', danger: false, hint: 'Agent for this chat' });
  return out;
}

/** The one mode badge: its label and its hover text. Ink for every mode, including Bypass. */
export interface ModeBadgeInfo { /** The mode id, so the badge draws that mode's own icon. */ mode: PermissionModeId; label: string; hint: string }

/**
 * A badge appears only where the mode changes from its parent. A chat shows one only when it runs in a mode
 * other than the one its project starts new chats in (`inherited`); a project shows one only when it differs from what new chats start
 * in everywhere. An inherited Bypass is said once, on the project, and again in each chat row's hover text (`modeHoverLabel`).
 */
export function modeBadge(mode: PermissionModeId | null | undefined, inherited: PermissionModeId, held: readonly SettableHeld[] = BYPASS_HELD.defaultHeld): ModeBadgeInfo | null {
  if (!mode) return null;
  const info = permissionModeInfo(mode);
  // Ask first is the quiet default. Naming it on every row that is safer than the project mode ate the title.
  if (mode === 'ask' || mode === inherited) return null;
  const description = mode === 'bypass' ? permissionModeDescription('bypass', 'claude', held) : info.description;
  return { mode, label: GLOSSARY.chip.mode(info.label, mode), hint: `Permission mode: ${info.label}. ${description}` };
}

/**
 * The mode word for a chat row's hover text. A badge is only for a mode that differs from the project; Bypass is still named
 * when the project itself starts chats in Bypass, so a row is never silent about an unattended chat.
 */
export function modeHoverLabel(mode: PermissionModeId | null | undefined, badge: ModeBadgeInfo | null): string {
  if (badge) return badge.label;
  if (mode === 'bypass') return permissionModeInfo('bypass').label;
  return '';
}

/** Lower-case words without punctuation: "What we have..???" and "what we have" are the same words. */
const words = (t: string): string[] => t.replace(/…$/, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const startsWithWords = (long: readonly string[], short: readonly string[]): boolean => short.length > 0 && short.length <= long.length && short.every((w, i) => long[i] === w);

/**
 * ticket 382 one repeated-preview rule: a preview line is shown only when it says more than the title. It is dropped when it is the title
 * again (any case or punctuation), or one is the other cut short at a word (a title made from the first prompt), so no row reads its
 * own name twice. "Fix" vs "Fixing the login" is not a repeat (whole words only).
 */
export function distinctPreview(title: string, preview: string): string {
  const p = words(preview);
  if (p.length === 0) return '';
  const t = words(title);
  return startsWithWords(p, t) || startsWithWords(t, p) ? '' : preview;
}

/** Markdown cut down to one plain line: fences, headings, emphasis and links gone, whitespace collapsed. */
export function plainLine(markdown: string, max: number): string {
  const one = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*+\d.\s|]+/gm, ' ').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/**
 * ticket 1328: what a chat stopped at a usage limit says about itself in the sidebar (second line and hover): "Limit reached · resets Mon 15:30".
 * The time is the one the agent's sentence named, in the person's own zone; never the raw sentence, never a zone name. '' when the chat is not at a limit.
 */
export function limitLine(session: Pick<Session, 'status' | 'lastError'>, now = Date.now()): string {
  if (session.status !== 'error' || !isLimitText(session.lastError)) return '';
  const at = limitTextReset(session.lastError, now);
  return at !== undefined ? `${CHAT_PILL.label.limit} \u00b7 resets ${whenText(at, now)}` : CHAT_PILL.label.limit;
}

/** A message is replaced when it changes, never edited, so its cut line is worked out once (the rows ask on every store update). */
const saidByMessage = new WeakMap<Message, { max: number; line: string }>();
function saidIn(m: Message, max: number): string {
  const hit = saidByMessage.get(m);
  if (hit && hit.max === max) return hit.line;
  const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ');
  const line = text.trim() ? plainLine(skipLead(text), max) : '';
  saidByMessage.set(m, { max, line });
  return line;
}

/**
 * ticket 217: the second line of a chat row on a wide window: what is happening (a request waiting, working, stopped), else
 * the end of the last answer when the chat is loaded, else its first prompt (what the host knows of an unopened chat).
 */
export function previewLine(session: Session, messages: readonly Message[] | undefined, permissions: readonly Permission[] | undefined, max: number): string {
  const ask = permissions?.[0];
  if (ask) return `Needs you: ${ask.title ?? `Allow ${ask.displayName ?? ask.tool}?`}`;
  if (session.status === 'working') return 'Working…';
  const limit = limitLine(session);
  if (limit) return limit;
  if (session.status === 'error') return session.lastError ? plainLine(skipLead(session.lastError), max) : CHAT_PILL.label.error;
  if (messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.role !== 'assistant') continue;
      const said = saidIn(m, max);
      if (said) return said;
    }
  }
  return session.preview ? plainLine(skipLead(session.preview), max) : '';
}

/**
 * ticket 1496 (H1): one line on where a chat stands, for its row's hover text. The preview line, except that a chat not loaded in this window
 * says its saved summary (when it has one) before its first prompt. Never repeats the title.
 */
export function standsLine(session: Session, title: string, messages: readonly Message[] | undefined, permissions: readonly Permission[] | undefined, max: number): string {
  const quiet = !permissions?.[0] && session.status !== 'working' && session.status !== 'error';
  const line = quiet && !messages && session.smart?.summary ? plainLine(skipLead(session.smart.summary), max) : previewLine(session, messages, permissions, max);
  return distinctPreview(title, line);
}
