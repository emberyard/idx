import { MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import type { NoticePart } from '@idx/protocol/schemas';
import { Button, FoldChevron, useFold } from '../ui';

type WithFresh = NoticePart & { fresh: NonNullable<NoticePart['fresh']> };

/**
 * IDX-1608: the one quiet divider where a coordinator chat (the CEO or a Team Lead) began a new conversation by rule. The transcript stays one continuous chat; everything
 * above stays here and is searchable. The row opens to the brief exactly as it was (or will be) handed to the new conversation, so the person can see what the coordinator
 * knows. Reads only the stored row; every word is in `MASTER_FRESH.copy`.
 */
export function FreshStartRow({ part, id }: { part: WithFresh; id?: string | undefined }) {
  const fold = useFold(id ?? null, false);
  const why = F.copy.dividerReason[part.fresh.reason];
  return (
    <div data-fresh-start data-fresh-reason={part.fresh.reason} data-fresh-delivered={part.fresh.delivered || undefined} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="h-px w-6 shrink-0 bg-border" />
        <p data-fresh-title className="min-w-0" title={why}>{part.title}</p>
        <span aria-hidden className="h-px min-w-6 flex-1 bg-border" />
        {part.detail ? (
          <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={fold.open} className="shrink-0 justify-start gap-1.5" data-fresh-toggle>
            <FoldChevron open={fold.open} />
            <span>{fold.open ? F.copy.hide : F.copy.show}</span>
          </Button>
        ) : null}
      </div>
      {fold.open && part.detail ? (
        <div {...fold.panelProps} data-fresh-brief className="mb-1 ml-8 mt-1 flex min-w-0 flex-col gap-1 text-foreground">
          <p data-fresh-why className="text-muted-foreground">{why}</p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{part.detail}</pre>
        </div>
      ) : null}
    </div>
  );
}
