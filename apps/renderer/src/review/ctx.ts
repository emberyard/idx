import { createContext, useContext } from 'react';
import type { ChangesScope, ReviewComment } from '../host/rpc';
import type { PickedLine } from '../panel/LineWhy';
import type { DraftTarget, FileModel, HunkModel } from './flatten';

/** What a revert left behind in this view, so a hunk can show "Reverted" and offer "Undo revert". */
export interface RevertInfo { undoToken: string | null; file: boolean }

/** Everything the rows of the diff need from the view: state to draw, and what a press does. One memoised object, so a row re-renders only when its own row changes. */
export interface BodyCtx {
  scope: ChangesScope;
  /** Whole chat: nothing is reverted or accepted there. */
  readOnly: boolean;
  /** ticket 1934: Accept works, Revert is not offered (a diff read from snapshots). */
  noRevert?: boolean;
  /** Whitespace hidden: hunk indexes differ, so per-hunk Revert and Accept are off. */
  whitespaceHidden: boolean;
  chatFiles: ReadonlySet<string>;
  cursor: string | null;
  charPx: number;
  viewportW: number;
  contentW: number;
  mode: 'unified' | 'split';
  wrap: boolean;
  isFileAccepted: (fm: FileModel) => boolean;
  reverted: ReadonlyMap<string, RevertInfo>;
  refused: ReadonlyMap<string, true>;
  /** A path whose untracked revert is waiting for its second press (Medium). */
  confirming: string | null;
  fileCommentCount: (path: string) => number;
  pinNumber: (c: ReviewComment) => number;
  expandedPins: ReadonlySet<string>;
  picked: PickedLine | null;
  /** The file the owner was sent to (a card row, a pin link): marked on its header. */
  targetPath: string | null;
  dragRange: { path: string; side: 'old' | 'new'; from: number; to: number } | null;
  act: {
    acceptHunk: (fm: FileModel, h: HunkModel) => void;
    acceptFile: (fm: FileModel) => void;
    revertHunk: (fm: FileModel, h: HunkModel) => void;
    revertFile: (fm: FileModel) => void;
    confirmRevertFile: (fm: FileModel) => void;
    cancelConfirm: () => void;
    undoRevert: (key: string) => void;
    showInCommit: () => void;
    toggleFile: (path: string) => void;
    toggleFold: (id: string) => void;
    showAll: (path: string) => void;
    showGenerated: (path: string) => void;
    openEditor: (path: string) => void;
    askAbout: (fm: FileModel, hunk?: HunkModel) => void;
    setCursor: (key: string) => void;
    pickLine: (p: PickedLine) => void;
    comment: (t: { path: string; side: 'old' | 'new'; line: number; hunkHash: string }) => void;
    startDrag: (t: { path: string; side: 'old' | 'new'; line: number; hunkHash: string }) => void;
    extendDrag: (t: { path: string; side: 'old' | 'new'; line: number }) => void;
    togglePin: (id: string) => void;
    commentOp: (op: 'delete' | 'resolve' | 'reopen', id: string) => void;
    addDraft: (target: DraftTarget, text: string) => void;
    cancelDraft: () => void;
    draftText: (text: string) => void;
    draftLines: (n: number) => void;
  };
}

export const BodyContext = createContext<BodyCtx | null>(null);
export function useBody(): BodyCtx {
  const v = useContext(BodyContext);
  if (!v) throw new Error('BodyContext missing');
  return v;
}
