import { ANSWER_MARKUP, CODE_FOLD } from '#config';
import { createContext } from 'react';
import { isShellBlock } from './shellRun';

/** FNV-1a over the code: a long block's fold id is stable across resume, reload and the streaming-to-final swap. */
function hash(s: string): string {
  let h: number = CODE_FOLD.hashSeed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, CODE_FOLD.hashPrime) >>> 0; }
  return h.toString(CODE_FOLD.hashRadix);
}

/** The fold id of a code block (the chat's fold memory keys on it). */
export const codeFoldId = (code: string): string => `code-${hash(code)}-${code.length}`;

export const codeLineCount = (code: string): number => code.split('\n').length;
/** Does a block of this code fold (more than the preview, with room to spare)? ticket 940: inside an answer shown in full, `min` is `CODE_FOLD.answerMinLines`. */
export const codeFolds = (code: string, min: number = CODE_FOLD.minLines, lang?: string): boolean => codeLineCount(code) > ((lang === 'diff' || lang === 'patch') ? Math.min(min, CODE_FOLD.diffMinLines) : min);
/**
 * ticket 2031: an answer's block names its language inside itself, at the top right, with no strip. It keeps a row of its own only where that
 * would cover text: a shell block (Run must never sit on the command) and a first line long enough to reach the language.
 */
export const codeKeepsRow = (lang: string | undefined, code: string): boolean => isShellBlock(lang, code) || (code.split('\n', 1)[0]?.length ?? 0) > ANSWER_MARKUP.codeLabelRoomChars;
/** ticket 940: the fold threshold for code blocks below (an answer shown in full raises it). */
export const CodeFoldMinContext = createContext<number>(CODE_FOLD.minLines);
/** The part shown while folded. */
export const codePreview = (code: string): string => code.split('\n').slice(0, CODE_FOLD.previewLines).join('\n');

/** Fold ids of the long fenced blocks in a piece of Markdown (same text the renderer hands to CodeBlock: no trailing newline). */
export function fencedCodeIds(markdown: string, min: number = CODE_FOLD.minLines): string[] {
  const ids: string[] = [];
  const fence = /^ {0,3}(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n {0,3}\1[`~]*[ \t]*$/gm;
  for (const m of markdown.matchAll(fence)) {
    const code = m[3] ?? '';
    if (codeFolds(code, min, (m[2] ?? '').trim().split(/\s+/)[0]?.toLowerCase())) ids.push(codeFoldId(code));
  }
  return ids;
}
