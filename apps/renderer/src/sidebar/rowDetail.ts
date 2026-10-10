import { DEFAULT_PERMISSION_MODE, MODELS, permissionModeInfo } from '#config';
import type { ModelInfo, Session } from '../host/rpc';
import { modelLabel } from '../composer/models';

export interface RowDetailContext {
  /** The host's cached model list (runtime, never hardcoded). */
  models: readonly ModelInfo[];
  /** The model last picked in this project (renderer prefs), if any. */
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
  if (session.model && session.model !== MODELS.defaultAlias) {
    const label = modelLabel(session.model, ctx.models);
    const defaults = [MODELS.defaultAlias, ctx.projectModel, ctx.profileModel]
      .filter((m): m is string => !!m)
      .map((m) => modelLabel(m, ctx.models));
    if (label !== MODELS.unknownLabel && !defaults.includes(label)) out.push({ text: label, danger: false });
  }
  // The mode word only when it is not the default mode ('ask'); words and danger come from config.
  if (session.permissionMode && session.permissionMode !== DEFAULT_PERMISSION_MODE) {
    const mode = permissionModeInfo(session.permissionMode);
    out.push({ text: mode.word, danger: mode.dangerous });
  }
  if (session.kind !== DEFAULT_KIND) out.push({ text: session.kind, danger: false });
  return out;
}
