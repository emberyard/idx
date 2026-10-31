import { CONTEXT_CHANGES } from '#config';
import { contextChangePhrases } from '@idx/protocol/context-changes';
import type { ContextChangesView } from '../host/rpc';

/**
 * Ticket 757: "Since last turn" in the context popover and in Details.
 * The compaction summary stays in the snapshot and is not rendered.
 */
export function ContextChangesSection({ view, cliName, variant }: { view: ContextChangesView; cliName: string; variant: 'popover' | 'details' }) {
  if (!view.current) {
    if (variant === 'popover') return null;
    return (
      <section data-testid="context-changes" data-variant="details" className="flex flex-col gap-1 px-3 py-2">
        <h3 className="text-xs font-medium text-muted-foreground">{CONTEXT_CHANGES.title}</h3>
        <p className="text-xs text-muted-foreground">{CONTEXT_CHANGES.noEarlier}</p>
      </section>
    );
  }
  const phrases = contextChangePhrases(view.current, view.diff, cliName);
  if (variant === 'details') {
    return (
      <section data-testid="context-changes" data-variant="details" className="flex flex-col gap-1 border-b border-border px-3 py-2">
        <h3 className="text-xs font-medium text-muted-foreground">{CONTEXT_CHANGES.title}</h3>
        <ul className="flex flex-col gap-0.5">
          {phrases.details.map((line) => <li key={line} className="text-xs text-foreground/90">{line}</li>)}
        </ul>
      </section>
    );
  }
  return (
    <div data-testid="context-changes" data-variant="popover" className="flex flex-col gap-1 border-t border-border pt-2">
      <h3 className="text-xs font-medium text-foreground/90">{CONTEXT_CHANGES.title}</h3>
      {phrases.note ? <p className="text-xs text-muted-foreground">{phrases.note}</p> : null}
      {phrases.rows.length > 0 ? (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left font-medium">{CONTEXT_CHANGES.kind}</th>
              <th className="text-right font-medium">{CONTEXT_CHANGES.now}</th>
              <th className="text-right font-medium">{CONTEXT_CHANGES.since}</th>
            </tr>
          </thead>
          <tbody>
            {phrases.rows.map((r) => (
              <tr key={r.key} data-change={r.key}>
                <td>{r.label}</td>
                <td className="text-right tabular-nums text-muted-foreground">{r.now}</td>
                <td className="text-right text-muted-foreground">{r.since}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
