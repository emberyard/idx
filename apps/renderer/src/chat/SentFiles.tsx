import { FILE_OPEN, SENT_FILES } from '#config';
import { FileText, Globe, Image as ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { basename, fileUrl } from '../lib/fileUrl';
import { formatBytes } from '../lib/format';
import { fileKindOf, FILE_KIND_LABEL } from '../details/fileKinds';
import { useFileMenu } from '../files/useFileMenu';
import { Tooltip } from '../ui';
import { type FileInfo, useChatLinks } from './ChatLinks';
import { isHtmlPath, isImagePath, resolveMentioned, sentFiles } from './links';
import { sentCalls, type ToolCall, type WorkEntry } from './timeline';

/*
 * ticket 152 / ticket 380: files Claude sent to the user with the CLI's SendUserFile tool. They sit under the answer text that
 * introduces them (under the work row when the turn has no text). A picture is a readable thumbnail with its name and size; any other
 * file is a card (icon, name, kind, size). Each is ONE control and follows the file-open model (FILE_OPEN): click opens it in Details
 * (an HTML page in the Browser panel), ⌘-click the other way, right-click the shared file menu. `display: 'attach'` never previews.
 */
export { sentCalls };

/** What a person reads under a file's name: its kind, size and (a picture) pixel size. A missing file says so instead. */
function facts(abs: string, info: FileInfo | null, dims: string | null): string {
  if (info && !info.exists) return SENT_FILES.copy.missing;
  return [FILE_KIND_LABEL[fileKindOf(abs)], dims, info?.size !== undefined ? formatBytes(info.size) : null].filter((x): x is string => !!x).join(' · ');
}

/** The file's info (exists, size) from the chat's project folder, read once. */
function useInfo(abs: string): FileInfo | null {
  const links = useChatLinks();
  const [info, setInfo] = useState<FileInfo | null>(null);
  useEffect(() => {
    let live = true;
    void links?.info(abs).then((i) => { if (live) setInfo(i); }, () => undefined);
    return () => { live = false; };
  }, [links, abs]);
  return info;
}

const cardBase = 'min-w-0 overflow-hidden rounded-lg border bg-card text-left transition-quick hover:bg-hover';

function Thumb({ abs, info, onBroken }: { abs: string; info: FileInfo | null; onBroken: () => void }) {
  const links = useChatLinks();
  const menu = useFileMenu<HTMLButtonElement>(() => links?.fileMenu(abs) ?? [], abs);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const maxW = SENT_FILES.thumbMaxWidth;
  const maxH = SENT_FILES.thumbMaxHeight;
  // Never bigger than the picture itself; a tall picture shows its top at a readable scale (the rest is one click away).
  const w = size ? Math.min(size.w, maxW) : maxW;
  const full = size ? Math.round(size.h * (w / size.w)) : maxH;
  const h = size ? Math.min(full, maxH) : maxH / 2;
  const cropped = size !== null && full > maxH;
  return (
    <>
      <Tooltip label={abs} className="max-w-full"><button ref={menu.ref} type="button" data-sent-image={abs} data-cropped={cropped || undefined} aria-label={FILE_OPEN.copy.chipTitle(basename(abs))} aria-description={abs}
        style={{ width: Math.max(w, SENT_FILES.thumbMinWidth) }}
        onClick={(e) => links?.openFile(abs, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' })} onContextMenu={menu.onContextMenu}
        className={cn(cardBase, 'flex max-w-full flex-col border-border')}>
        <span className="flex w-full items-center justify-center bg-well" style={{ height: h }}>
          <img src={fileUrl(abs)} alt={basename(abs)} onError={onBroken} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={{ width: w, height: h }} className={cn('block', cropped ? 'object-cover object-top' : 'object-contain')} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5 border-t border-border px-2.5 py-1.5">
          <span className="flex min-w-0 items-center gap-1.5 text-sm text-foreground"><ImageIcon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">{basename(abs)}</span></span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">{facts(abs, info, size ? `${size.w}×${size.h}` : null)}{cropped ? ` · ${SENT_FILES.copy.cropped}` : ''}</span>
        </span>
      </button></Tooltip>
      {menu.menu}
    </>
  );
}

function FileCard({ abs, info }: { abs: string; info: FileInfo | null }) {
  const links = useChatLinks();
  const missing = info !== null && !info.exists;
  const Icon = isHtmlPath(abs) ? Globe : FileText;
  const menu = useFileMenu<HTMLButtonElement>(() => links?.fileMenu(abs) ?? [], abs);
  const hint = missing ? `${FILE_OPEN.copy.missingTitle}: ${abs}` : abs;
  return (
    <>
      <Tooltip label={hint} className="max-w-full"><button ref={menu.ref} type="button" data-sent-file={abs} data-missing={missing || undefined} aria-label={FILE_OPEN.copy.chipTitle(basename(abs))} aria-description={hint}
        style={{ width: SENT_FILES.fileCardWidth }}
        onClick={(e) => links?.openFile(abs, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' })} onContextMenu={menu.onContextMenu}
        className={cn(cardBase, 'flex max-w-full items-center gap-2.5 border-border px-2.5 py-2', missing && 'text-muted-foreground')}>
        <span className="flex size-control shrink-0 items-center justify-center rounded-md bg-well"><Icon aria-hidden className="size-icon text-muted-foreground" /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-sm', missing ? 'text-muted-foreground' : 'font-medium text-foreground')}>{basename(abs)}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">{facts(abs, info, null)}</span>
        </span>
        {missing ? null : <span aria-hidden className="shrink-0 text-xs text-muted-foreground">{SENT_FILES.copy.open}</span>}
      </button></Tooltip>
      {menu.menu}
    </>
  );
}

/** ticket 365: ONE control per file: the card (or the picture) is the way in; there is no second Preview button and no pop-up window of its own. */
function SentItem({ abs, preview }: { abs: string; preview: boolean }) {
  // A picture outside every project folder cannot be read by the app's file scheme: it falls back to a card.
  const [broken, setBroken] = useState(false);
  const info = useInfo(abs);
  if (preview && !broken && isImagePath(abs) && info?.exists !== false) return <Thumb abs={abs} info={info} onBroken={() => setBroken(true)} />;
  return <FileCard abs={abs} info={info} />;
}

export function SentFilesCard({ call }: { call: ToolCall }) {
  const links = useChatLinks();
  const sent = sentFiles(call.input);
  if (!sent || !links) return null;
  const preview = sent.display !== 'attach';
  return (
    <div data-sent-files={call.id} className="flex min-w-0 flex-col gap-2 py-2">
      <p className="text-xs font-normal text-muted-foreground">{SENT_FILES.copy.heading(sent.files.length)}</p>
      {sent.caption ? <p className="text-sm text-muted-foreground">{sent.caption}</p> : null}
      <ul aria-label="Files sent to you" className="flex min-w-0 flex-wrap items-start gap-3">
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
  return <SentCalls calls={sentCalls(entries)} />;
}

/** The given SendUserFile calls, in order (an answer carries its own under its text). */
export function SentCalls({ calls }: { calls: readonly ToolCall[] }) {
  if (calls.length === 0) return null;
  return <>{calls.map((c) => <SentFilesCard key={c.id} call={c} />)}</>;
}
