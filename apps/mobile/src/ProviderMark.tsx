import { resolveProviderMark } from '@idx/protocol/provider-marks';
import { PROVIDER_MARK_COPY } from '@idx/protocol/config';
import type { BrandIconSize } from '@idx/protocol/brand-icons';
import { BrandMark } from './BrandMark';
import { useTheme } from './theme';

export interface ProviderMarkInfo {
  /** A `BrandIconId` (the company, or the neutral `generic`). */
  readonly id: string;
  /** "OpenAI · gpt-5": the company and the model, or the model alone when the company is not known. */
  readonly label: string;
  readonly known: boolean;
}

/**
 * IDX-1677: the company behind a chat's model (same table and words as the desktop and the phone site, IDX-1674). Only the agents whose lists hold other
 * companies' models (OpenCode, Cursor) show it; a chat whose own mark already names the company, or one with no model yet, gets null (the agent's mark stays).
 * A model nobody can name draws the neutral mark and no company: never a guess.
 */
export function providerMarkFor(kind: string | null | undefined, model: string | null | undefined): ProviderMarkInfo | null {
  const m = model?.trim();
  if (!kind || !m || !PROVIDER_MARK_COPY.multiCompanyAgents.includes(kind)) return null;
  const r = resolveProviderMark({ model: m });
  return { id: r.mark, label: PROVIDER_MARK_COPY.label(r.company, m), known: r.known };
}

/** Monochrome (the muted ink, or `ink` when given); every company mark is a single-colour silhouette, so no vendor colour is invented. */
export function ProviderMark({ kind, model, size = 14, ink }: { kind: string | null | undefined; model: string | null | undefined; size?: BrandIconSize; ink?: string }) {
  const { c } = useTheme();
  const info = providerMarkFor(kind, model);
  if (!info) return null;
  return <BrandMark id={info.id} size={size} mono={ink ?? c['muted-foreground']} label={info.label} />;
}
