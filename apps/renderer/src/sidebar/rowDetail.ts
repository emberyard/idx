import { DEFAULT_PERMISSION_MODE, MODE_ROW_PREFIX, MODELS, type PermissionModeId, permissionModeInfo } from '#config';
import type { Message, ModelInfo, Permission, Session } from '../host/rpc';
import { modelLabel } from '../composer/models';

export interface RowDetailContext {
  /** The host's cached model list (runtime, never hardcoded). */
  models: readonly ModelInfo[];
  /** The model a new session here would preselect (project pick, else last used anywhere), if any. */
  projectModel: string | null;
  /** The session profile's own model, if it sets one. */
  profileModel: string | null;
  /** The mode a new chat here starts in (the project's pick, else Settings). Only a chat in another mode names it. */
  defaultMode?: PermissionModeId | undefined;
}

export interface RowPart {
  text: string;
  /** Danger styling (a mode that runs tools without approval). */
  danger: boolean;
  /** What the part is, in words, for the row's tooltip ("Permission mode: Auto. A classifier ..."). */
  hint?: string;
}

/** The provider most sessions run; only others are named, by their proper name ("Gemini"). */
const providerName = (kind: Session['kind']): string => (MODELS.providerLabel as Record<string, string>)[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
const DEFAULT_KIND: Session['kind'] = 'claude';

/**
 * The second line of a sidebar row: only what differs from the defaults, in the order
 * model · mode · provider, each in words ("Mode: Auto", "Gemini"; ticket 230). Empty = the row is a single line.
 */
export function rowDetail(session: Session, ctx: RowDetailContext): RowPart[] {
  const out: RowPart[] = [];
  // Strict precedence, as a new session resolves it: the preselected model (project pick, else last used
  // anywhere), else the profile's model, else the CLI default. A session without a model runs the profile's model, else the CLI default.
  const expected = ctx.projectModel ?? ctx.profileModel ?? MODELS.defaultAlias;
  const effective = session.model ?? ctx.profileModel ?? MODELS.defaultAlias;
  const label = modelLabel(effective, ctx.models);
  if (label !== MODELS.unknownLabel && label !== modelLabel(expected, ctx.models)) out.push({ text: label, danger: false });
  // The mode only when it is not the mode a new chat starts in (Settings / the project's pick, else Ask first) or it is dangerous; the name is
  // the one config name, the same as the composer's picker.
  // ticket 330: a mode that runs tools without asking (Bypass) is always named, even when it is what new chats here start in: an inherited Bypass is never silent.
  if (session.permissionMode && (session.permissionMode !== (ctx.defaultMode ?? DEFAULT_PERMISSION_MODE) || permissionModeInfo(session.permissionMode).dangerous)) {
    const mode = permissionModeInfo(session.permissionMode);
    out.push({ text: `${MODE_ROW_PREFIX} ${mode.label}`, danger: mode.dangerous, hint: `Permission mode: ${mode.label}. ${mode.description}` });
  }
  if (session.kind !== DEFAULT_KIND) out.push({ text: providerName(session.kind), danger: false, hint: 'Agent for this chat' });
  return out;
}

/** Markdown cut down to one plain line: fences, headings, emphasis and links gone, whitespace collapsed. */
export function plainLine(markdown: string, max: number): string {
  const one = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*+\d.\s|]+/gm, ' ').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/**
 * ticket 217: the second line of a chat row on a wide window: what is happening (a request waiting, working, stopped), else
 * the end of the last answer when the chat is loaded, else its first prompt (what the host knows of an unopened chat).
 */
export function previewLine(session: Session, messages: readonly Message[] | undefined, permissions: readonly Permission[] | undefined, max: number): string {
  const ask = permissions?.[0];
  if (ask) return `Needs you: ${ask.title ?? `Allow ${ask.displayName ?? ask.tool}?`}`;
  if (session.status === 'working') return 'Working…';
  if (session.status === 'error') return session.lastError ? plainLine(session.lastError, max) : 'Stopped with an error';
  if (messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.role !== 'assistant') continue;
      const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ');
      if (text.trim()) return plainLine(text, max);
    }
  }
  return session.preview ? plainLine(session.preview, max) : '';
}
