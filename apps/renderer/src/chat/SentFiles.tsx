import { CHAT_LINKS, FILE_OPEN } from '#config';
import { FileText, Globe } from 'lucide-react';
import { useState } from 'react';
import { basename, fileUrl } from '../lib/fileUrl';
import { useFileMenu } from '../files/useFileMenu';
import { useChatLinks } from './ChatLinks';
import { isHtmlPath, isImagePath, resolveMentioned, sentFiles } from './links';
import type { ToolCall, WorkEntry } from './timeline';

/*
 * ticket 152: files Claude sent to the user with the CLI's SendUserFile tool, shown under the turn's work row (visible
 * without opening it). Images are thumbnails that open a larger preview; HTML is a card that opens in the Browser panel;
 * anything else is a file card that opens in the Files viewer. `display: 'attach'` never previews inline.
 */

/** The SendUserFile calls of a work row that finished (a failed or still running call sent nothing yet). */
export function sentCalls(entries: readonly WorkEntry[]): ToolCall[] {
  return entries.flatMap((e) => (e.kind === 'tool' && e.call.name === CHAT_LINKS.sendFileTool && e.call.output !== null && !e.call.isError ? [e.call] : []));
}

function Thumb({ abs, onBroken }: { abs: string; onBroken: () => void }) {
  const links = useChatLinks();
  const menu = useFileMenu<HTMLButtonElement>(() => links?.fileMenu(abs) ?? [], abs);
  return (
    <>
      <button ref={menu.ref} type="button" data-sent-image={abs} aria-label={FILE_OPEN.copy.chipTitle(basename(abs))} title={abs}
        onClick={(e) => links?.openFile(abs, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' })} onContextMenu={menu.onContextMenu}
        className="block overflow-hidden rounded-lg border border-border bg-well transition-quick hover:border-muted-foreground/50">
        <img src={fileUrl(abs)} alt={basename(abs)} onError={onBroken} className="block max-h-sent-thumb max-w-sent-thumb object-contain" />
      </button>
      {menu.menu}
    </>
  );
}

function FileCard({ abs }: { abs: string }) {
  const links = useChatLinks();
  const Icon = isHtmlPath(abs) ? Globe : FileText;
  const menu = useFileMenu<HTMLButtonElement>(() => links?.fileMenu(abs) ?? [], abs);
  return (
    <>
      <button ref={menu.ref} type="button" data-sent-file={abs} aria-label={FILE_OPEN.copy.chipTitle(basename(abs))} title={abs}
        onClick={(e) => links?.openFile(abs, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' })} onContextMenu={menu.onContextMenu}
        className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-left text-sm transition-quick hover:bg-hover">
        <Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-foreground">{basename(abs)}</span>
      </button>
      {menu.menu}
    </>
  );
}

/** ticket 365: ONE control per file: the chip (or the picture) is the way in; there is no second Preview button and no pop-up window of its own. */
function SentItem({ abs, preview }: { abs: string; preview: boolean }) {
  // A picture outside every project folder cannot be read by the app's file scheme: it falls back to a card.
  const [broken, setBroken] = useState(false);
  if (preview && !broken && isImagePath(abs)) return <Thumb abs={abs} onBroken={() => setBroken(true)} />;
  return <FileCard abs={abs} />;
}

export function SentFilesCard({ call }: { call: ToolCall }) {
  const links = useChatLinks();
  const sent = sentFiles(call.input);
  if (!sent || !links) return null;
  const preview = sent.display !== 'attach';
  return (
    <div data-sent-files={call.id} className="flex min-w-0 flex-col gap-1.5 py-2">
      {sent.caption ? <p className="text-sm text-muted-foreground">{sent.caption}</p> : null}
      <ul aria-label="Files sent to you" className="flex min-w-0 flex-wrap items-start gap-2">
        {sent.files.map((f) => {
          const abs = resolveMentioned(links.root, f);
          return <li key={f} className="min-w-0 max-w-full"><SentItem abs={abs} preview={preview} /></li>;
        })}
      </ul>
    </div>
  );
}

/** Every finished SendUserFile call of a work row, in order. */
export function SentFiles({ entries }: { entries: readonly WorkEntry[] }) {
  const calls = sentCalls(entries);
  if (calls.length === 0) return null;
  return <>{calls.map((c) => <SentFilesCard key={c.id} call={c} />)}</>;
}
