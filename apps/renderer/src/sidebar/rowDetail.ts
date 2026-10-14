import { DEFAULT_PERMISSION_MODE, MODELS, permissionModeInfo } from '#config';
import type { Message, ModelInfo, Permission, Session } from '../host/rpc';
import { modelLabel } from '../composer/models';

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
}

/** The provider most sessions run; only others are named. */
const DEFAULT_KIND: Session['kind'] = 'claude';

/**
 * The second line of a sidebar row: only what differs from the defaults, in the order
 * model · mode · provider. Empty = the row is a single line.
 */
export function rowDetail(session: Session, ctx: RowDetailContext): RowPart[] {
  const out: RowPart[] = [];
  // Strict precedence, as a new session resolves it: the preselected model (project pick, else last used
  // anywhere), else the profile's model, else the CLI default. A session without a model runs the profile's model, else the CLI default.
  const expected = ctx.projectModel ?? ctx.profileModel ?? MODELS.defaultAlias;
  const effective = session.model ?? ctx.profileModel ?? MODELS.defaultAlias;
  const label = modelLabel(effective, ctx.models);
  if (label !== MODELS.unknownLabel && label !== modelLabel(expected, ctx.models)) out.push({ text: label, danger: false });
  // The mode word only when it is not the default mode ('ask'); words and danger come from config.
  if (session.permissionMode && session.permissionMode !== DEFAULT_PERMISSION_MODE) {
    const mode = permissionModeInfo(session.permissionMode);
    out.push({ text: mode.word, danger: mode.dangerous });
  }
  if (session.kind !== DEFAULT_KIND) out.push({ text: session.kind, danger: false });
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
