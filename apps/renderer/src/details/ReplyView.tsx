import { MarkdownPage } from './MarkdownPage';

/** Ticket 1724: a finished background agent's report, read in Details instead of in the thread. The text is the stored row's; nothing is fetched. */
export function ReplyView({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <div data-details-reply={id} className="flex min-w-0 flex-col gap-2">
      <h2 className="text-sm font-medium text-foreground">{title}</h2>
      <MarkdownPage text={text} path="/" />
    </div>
  );
}
