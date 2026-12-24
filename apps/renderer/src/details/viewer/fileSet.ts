import { VIEWER } from '@idx/protocol/config-viewer';
import { CHAT_LINKS } from '#config';
import { useEffect, useMemo, useState } from 'react';
import { findPathsInText, resolveMentioned, sentFiles } from '../../chat/links';
import type { TimelineItem, ToolCall } from '../../chat/timeline';
import { preload } from '../../host/preload';
import { fileKindOf, type FileKind } from '../fileKinds';
import { editedPath } from '../itemKinds';

/**
 * ticket 1899: the files Next and Previous step through, from what the chat already holds: the files of the answer the file on screen belongs to
 * (written, sent, or named in its words), else every file of the chat. Code stays with code: stepping through reports never lands in a source file.
 */
export interface FileSet { files: readonly string[]; at: number; scope: 'answer' | 'chat' }

const isCode = (path: string): boolean => fileKindOf(path) === 'code';
const MEDIA: readonly FileKind[] = ['image', 'svg', 'video'];
export const isMedia = (path: string): boolean => MEDIA.includes(fileKindOf(path));

/** One list per turn (a turn starts at a message of the person's), each file once, in the order it came up. */
export function filesByTurn(items: readonly TimelineItem[], root: string): string[][] {
  const turns: string[][] = [];
  let now = new Set<string>();
  const close = (): void => { if (now.size > 0) turns.push([...now]); now = new Set(); };
  const call = (c: ToolCall): void => {
    if (c.isError) return;
    const edited = editedPath(c);
    if (edited) now.add(resolveMentioned(root, edited));
    if (c.name === CHAT_LINKS.sendFileTool) for (const f of sentFiles(c.input)?.files ?? []) now.add(resolveMentioned(root, f));
  };
  for (const it of items) {
    if (it.kind === 'user') close();
    else if (it.kind === 'work') { for (const e of it.entries) if (e.kind === 'tool') call(e.call); }
    else if (it.kind === 'agent') { for (const e of it.steps) if (e.kind === 'tool') call(e.call); }
    else if (it.kind === 'text') {
      for (const c of it.sent ?? []) call(c);
      // A file a script made is only named in the answer's words: the kinds a person looks at count, source files do not.
      for (const m of findPathsInText(it.text)) { const p = resolveMentioned(root, m.path); if (!isCode(p)) now.add(p); }
    }
  }
  close();
  return turns;
}

export function fileSetOf(turns: readonly (readonly string[])[], path: string): FileSet {
  const like = (files: readonly string[]): string[] => files.filter((f) => isCode(f) === isCode(path) || f === path);
  const answer = like(turns.findLast((t) => t.includes(path)) ?? []);
  const scope = answer.length > 1 ? 'answer' : 'chat';
  let files = scope === 'answer' ? answer : like([...new Set(turns.flat())]);
  if (!files.includes(path)) files = [path];
  if (files.length > VIEWER.setMax) { const at = files.indexOf(path); const from = Math.min(Math.max(0, at - Math.floor(VIEWER.setMax / 2)), files.length - VIEWER.setMax); files = files.slice(from, from + VIEWER.setMax); }
  return { files, at: files.indexOf(path), scope };
}

/** The set of the file on screen, without files that are not on disk (the one on screen stays, whatever its state). */
export function useFileSet(timeline: readonly TimelineItem[], root: string, path: string): FileSet {
  const all = useMemo(() => fileSetOf(filesByTurn(timeline, root), path), [timeline, root, path]);
  const key = all.files.join('\n');
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const files = key.split('\n');
    if (files.length < 2) return undefined;
    let live = true;
    void preload().pathInfo(files).then((info) => {
      if (!live || !info) return;
      const missing = files.filter((_, i) => info[i] === null);
      setGone((was) => (was.size === missing.length && missing.every((f) => was.has(f)) ? was : new Set(missing)));
      // A picture outside the project folder is served once it was asked for: its thumbnail in the strip needs that too.
      for (const [i, f] of files.entries()) if (info[i] !== null && isMedia(f)) void preload().viewFile(f);
    }, () => undefined);
    return () => { live = false; };
  }, [key]);
  return useMemo(() => {
    if (gone.size === 0) return all;
    const files = all.files.filter((f) => f === path || !gone.has(f));
    return { ...all, files, at: files.indexOf(path) };
  }, [all, gone, path]);
}
