import { PROVIDER_MARK_COPY } from '#config';
import { resolveProviderMark } from '@idx/protocol/provider-marks';
import type { BrandIconToken } from '@idx/protocol/brand-icons';
import { BrandIcon } from './BrandIcon';
import { cn } from '../lib/cn';

/**
 * Ticket 1674: the company behind a model (or a provider line): the company's mark, else the neutral one. The one component for every
 * model, provider or usage line. `named` makes it the label ("OpenAI · GPT-5.5", role=img); a row that already says its name keeps it
 * decorative (`data-provider-name` still carries the words for tests and the tooltip). Monochrome by default, like every company mark;
 * Settings > Appearance > Agent marks > Colour applies through BrandIcon.
 */
export function ProviderMark({ provider, model, name, size = 'icon', named = false, className }: {
  provider?: string | null | undefined;
  /** The model id (`openai/gpt-5.5`): its family says the company before the provider does. */
  model?: string | null | undefined;
  /** The model's name as shown, for the label. */
  name?: string | null | undefined;
  size?: BrandIconToken;
  named?: boolean;
  className?: string;
}) {
  const r = resolveProviderMark({ provider, model });
  const label = PROVIDER_MARK_COPY.label(r.company, name ?? null);
  return (
    <span data-provider-mark={r.known ? r.mark : 'generic'} data-provider-name={label} {...(named && label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}>
      <BrandIcon id={r.mark} size={size} />
    </span>
  );
}
