import { CHAT_LINKS, DETAILS } from '#config';
import { FileText, Globe, PanelRight } from 'lucide-react';
import { useState } from 'react';
import { basename, fileUrl } from '../lib/fileUrl';
import { Dialog } from '../ui';
import { useChatLinks } from './ChatLinks';
import { OpenChip } from '../details/OpenChip';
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

function Thumb({ abs, onOpen, onBroken }: { abs: string; onOpen: () => void; onBroken: () => void }) {
  return (
    <button type="button" aria-label={`Preview ${basename(abs)}`} title={abs} onClick={onOpen}
      className="block overflow-hidden rounded-lg border border-border bg-well transition-quick hover:border-muted-foreground/50">
      <img src={fileUrl(abs)} alt={basename(abs)} onError={onBroken} className="block max-h-sent-thumb max-w-sent-thumb object-contain" />
    </button>
  );
}

function FileCard({ abs, onOpen }: { abs: string; onOpen: () => void }) {
  const Icon = isHtmlPath(abs) ? Globe : FileText;
  return (
    <button type="button" data-sent-file={abs} title={abs} onClick={onOpen}
      className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-left text-sm transition-quick hover:bg-hover">
      <Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate text-foreground">{basename(abs)}</span>
      {isHtmlPath(abs) ? <span className="shrink-0 text-xs text-muted-foreground">{CHAT_LINKS.openInPanel}</span> : null}
    </button>
  );
}

function SentItem({ abs, preview, onEnlarge }: { abs: string; preview: boolean; onEnlarge: (abs: string) => void }) {
  const links = useChatLinks();
  // A picture outside every project folder cannot be read by the app's file scheme: it falls back to a card.
  const [broken, setBroken] = useState(false);
  const open = () => links?.openFile(abs);
  // ticket 263: next to the card, a small Preview opens the file in Details (rendered by kind; the card itself keeps its old action).
  const chip = <OpenChip item={{ kind: 'file', id: abs }} label={DETAILS.file.copy.previewTitle(basename(abs))}><PanelRight aria-hidden />{DETAILS.file.copy.preview}</OpenChip>;
  if (preview && !broken && isImagePath(abs)) return <div className="flex items-end gap-1.5"><Thumb abs={abs} onOpen={() => onEnlarge(abs)} onBroken={() => setBroken(true)} />{chip}</div>;
  return <div className="flex min-w-0 items-center gap-1.5"><FileCard abs={abs} onOpen={open} />{chip}</div>;
}

export function SentFilesCard({ call }: { call: ToolCall }) {
  const links = useChatLinks();
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const sent = sentFiles(call.input);
  if (!sent || !links) return null;
  const preview = sent.display !== 'attach';
  return (
    <div data-sent-files={call.id} className="flex min-w-0 flex-col gap-1.5 py-2">
      {sent.caption ? <p className="text-sm text-muted-foreground">{sent.caption}</p> : null}
      <ul aria-label="Files sent to you" className="flex min-w-0 flex-wrap items-start gap-2">
        {sent.files.map((f) => {
          const abs = resolveMentioned(links.root, f);
          return <li key={f} className="min-w-0 max-w-full"><SentItem abs={abs} preview={preview} onEnlarge={setEnlarged} /></li>;
        })}
      </ul>
      <Dialog open={enlarged !== null} onOpenChange={(o) => { if (!o) setEnlarged(null); }} title={enlarged ? basename(enlarged) : 'Image'}
        className="w-auto max-w-lightbox-w">
        {enlarged ? (
          <div className="p-4 pt-3">
            <img src={fileUrl(enlarged)} alt={basename(enlarged)} className="max-h-lightbox-h max-w-full rounded-lg object-contain" />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

/** Every finished SendUserFile call of a work row, in order. */
export function SentFiles({ entries }: { entries: readonly WorkEntry[] }) {
  const calls = sentCalls(entries);
  if (calls.length === 0) return null;
  return <>{calls.map((c) => <SentFilesCard key={c.id} call={c} />)}</>;
}
