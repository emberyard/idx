import { VIEWER } from '@idx/protocol/config-viewer';
import { useEffect, useState } from 'react';
import { useHostUi } from '../../host/hostSession';
import { type FileStamp, preload } from '../../host/preload';

export interface DiskState {
  /** `undefined` = not known yet; `null` = nothing is at this path. */
  stamp: FileStamp | null | undefined;
  /** Changes when the file on disk changed (and settled): what a preview is drawn again for. */
  rev: string;
  /** True once the file changed while it was on screen. */
  changed: boolean;
}
const UNKNOWN: DiskState = { stamp: undefined, rev: '', changed: false };
const keyOf = (s: FileStamp | null | undefined): string => (s === undefined ? '?' : s === null ? 'gone' : `${s.mtime}-${s.size}`);

/**
 * ticket 1899: the file on screen, looked at every `VIEWER.lookMs`. A script, another agent or an editor can write it, so the chat's own edits
 * are not enough. A change counts once the file held still for one look (a video still being written is not read halfway), or after
 * `settleMaxMs` for one that keeps growing (a log). One look per viewer, none while the window is hidden. A chat on another computer has its files
 * there: they are read through its host, and only the chat's own edits draw them again.
 */
export function useFileStamp(path: string): DiskState {
  const [state, setState] = useState<{ of: string; disk: DiskState }>({ of: path, disk: UNKNOWN });
  const remote = useHostUi((s) => s.remote);
  useEffect(() => {
    if (remote) { setState({ of: path, disk: { stamp: undefined, rev: 'remote', changed: false } }); return undefined; }
    let live = true;
    let timer: number | undefined;
    let drawn: string | null = null;
    let last = '';
    let movingSince = 0;
    const look = async (): Promise<void> => {
      if (!document.hidden || drawn === null) {
        const stamp = await preload().viewFile(path);
        if (!live) return;
        const key = keyOf(stamp);
        const now = Date.now();
        if (key !== drawn) {
          if (movingSince === 0) movingSince = now;
          if (drawn === null || key === last || now - movingSince >= VIEWER.settleMaxMs) {
            const first = drawn === null;
            drawn = key;
            movingSince = 0;
            setState({ of: path, disk: { stamp, rev: key, changed: !first } });
          }
        } else movingSince = 0;
        last = key;
        if (stamp === undefined) return; // this main cannot look: the chat's own edits still refresh the text
      }
      timer = window.setTimeout(() => void look(), VIEWER.lookMs);
    };
    void look();
    return () => { live = false; window.clearTimeout(timer); };
  }, [path, remote]);
  return state.of === path ? state.disk : UNKNOWN;
}
