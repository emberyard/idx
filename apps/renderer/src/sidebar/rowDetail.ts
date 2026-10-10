import { DEFAULT_PERMISSION_MODE, MODELS, permissionModeInfo } from '#config';
import type { ModelInfo, Session } from '../host/rpc';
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
