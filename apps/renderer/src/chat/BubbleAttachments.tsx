import { ACP_TURN } from '#config';
import { basename } from '../lib/fileUrl';
import { ImageChip } from './ImageChip';

/**
 * Images sent with a prompt, as a compact chip row inside the user bubble: a thumbnail in its own proportions and the
 * file name (never the full-size image, which used to take over the transcript). A chip opens the image in a preview;
 * one that cannot be loaded says so with its name and Retry (ticket 224).
 */
export function BubbleAttachments({ paths, names, held = false }: { paths: string[]; names?: string[] | undefined; held?: boolean | undefined }) {
  // ticket 148: a friendly name ("Screenshot 1", or the file's own name), never the generated <uuid>.png.
  const nameOf = (p: string) => names?.[paths.indexOf(p)] ?? basename(p);
  if (paths.length === 0) return null;
  return (
    <ul aria-label={held ? 'Not sent' : 'Attached images'} data-held={held || undefined} className="flex flex-wrap justify-end gap-2">
      {paths.map((p) => (
        <li key={p} className="min-w-0"><ImageChip path={p} name={nameOf(p)} showName mark={held ? ACP_TURN.pictureMark : undefined} attach={{}} /></li>
      ))}
    </ul>
  );
}
