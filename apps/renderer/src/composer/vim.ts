/**
 * Ticket 359: a small modal layer for the message box. Pure: the textarea applies the result.
 * Insert mode leaves every key to the box (Enter still follows the usual send rules). Normal mode never sends.
 */
import { VIM_COMPOSER } from '@idx/protocol/config';

export type VimMode = 'insert' | 'normal';

export interface VimSnap { text: string; head: number }

export interface VimMemory {
  mode: VimMode;
  pending: '' | 'd' | 'y';
  yank: string;
  linewise: boolean;
  undo: VimSnap[];
  /** Text when this insert began, so leaving insert can undo the typing as one step. */
  insertBase: VimSnap | null;
}

export interface VimBox { text: string; head: number; memory: VimMemory }

export interface VimKeyIn {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

export const freshVim = (): VimMemory => ({ mode: 'insert', pending: '', yank: '', linewise: false, undo: [], insertBase: null });

const clone = (m: VimMemory): VimMemory => ({ ...m, undo: m.undo.slice() });

function lineAt(text: string, head: number): { start: number; end: number } {
  const pos = Math.max(0, Math.min(head, text.length));
  const start = text.lastIndexOf('\n', pos - 1) + 1;
  const nl = text.indexOf('\n', Math.min(pos, text.length));
  return { start, end: nl < 0 ? text.length : nl };
}

/** Normal mode keeps the caret on a character, or on an empty line's only spot. */
function clampNormal(text: string, head: number): number {
  const { start, end } = lineAt(text, head);
  if (end === start) return start;
  if (head >= end) return end - 1;
  return Math.max(start, head);
}

function cls(ch: string): 'w' | 's' | 'p' {
  if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') return 's';
  if (/[A-Za-z0-9_]/.test(ch)) return 'w';
  return 'p';
}

function moveW(text: string, head: number): number {
  if (text.length === 0) return 0;
  let i = Math.min(head, text.length - 1);
  const kind = cls(text[i] ?? ' ');
  if (kind !== 's') while (i < text.length && cls(text[i] ?? ' ') === kind) i += 1;
  else i += 1;
  while (i < text.length && cls(text[i] ?? ' ') === 's') i += 1;
  return i >= text.length ? clampNormal(text, text.length) : i;
}

function moveB(text: string, head: number): number {
  if (head <= 0 || text.length === 0) return 0;
  let i = Math.min(head, text.length) - 1;
  while (i > 0 && cls(text[i] ?? ' ') === 's') i -= 1;
  const kind = cls(text[i] ?? ' ');
  while (i > 0 && cls(text[i - 1] ?? ' ') === kind && kind !== 's') i -= 1;
  return i;
}

function atCol(line: { start: number; end: number }, col: number): number {
  const len = line.end - line.start;
  if (len <= 0) return line.start;
  return line.start + Math.min(Math.max(0, col), len - 1);
}

function moveLine(text: string, head: number, dir: 1 | -1): number {
  const line = lineAt(text, head);
  const col = head - line.start;
  if (dir < 0) {
    if (line.start === 0) return clampNormal(text, head);
    return atCol(lineAt(text, line.start - 1), col);
  }
  if (line.end >= text.length) return clampNormal(text, head);
  return atCol(lineAt(text, line.end + 1), col);
}

function pushUndo(m: VimMemory, snap: VimSnap): void {
  const top = m.undo[m.undo.length - 1];
  if (top && top.text === snap.text && top.head === snap.head) return;
  m.undo.push(snap);
  if (m.undo.length > VIM_COMPOSER.undoCap) m.undo.shift();
}

function beginInsert(box: VimBox, head: number): VimBox {
  const memory = clone(box.memory);
  memory.mode = 'insert';
  memory.pending = '';
  memory.insertBase = { text: box.text, head };
  return { text: box.text, head, memory };
}

function deleteLine(text: string, head: number): { text: string; head: number; yanked: string } {
  const { start, end } = lineAt(text, head);
  const yanked = text.slice(start, end);
  if (end < text.length) return { text: text.slice(0, start) + text.slice(end + 1), head: start, yanked };
  if (start > 0) return { text: text.slice(0, start - 1), head: clampNormal(text.slice(0, start - 1), start - 1), yanked };
  return { text: '', head: 0, yanked };
}

function paste(text: string, head: number, yank: string, linewise: boolean): { text: string; head: number } {
  if (yank === '') return { text, head: clampNormal(text, head) };
  if (linewise) {
    const { end } = lineAt(text, head);
    if (text.length === 0) return { text: yank, head: 0 };
    if (end < text.length) {
      const at = end + 1;
      return { text: text.slice(0, at) + yank + '\n' + text.slice(at), head: at };
    }
    const at = text.endsWith('\n') ? text.length : text.length + 1;
    const next = (text.endsWith('\n') ? text : `${text}\n`) + yank;
    return { text: next, head: at };
  }
  const at = Math.min(clampNormal(text, head) + 1, text.length);
  const next = text.slice(0, at) + yank + text.slice(at);
  return { text: next, head: at + yank.length - 1 };
}

function command(box: VimBox, key: string): VimBox | null {
  const memory = clone(box.memory);
  memory.pending = '';
  const text = box.text;
  const head = clampNormal(text, box.head);
  const line = lineAt(text, head);
  const stay = (nextHead: number, nextText = text): VimBox => ({ text: nextText, head: nextHead, memory });
  if (key === 'h') return stay(head > line.start ? head - 1 : head);
  if (key === 'l') return stay(head < line.end - 1 ? head + 1 : head);
  if (key === 'j') return stay(moveLine(text, head, 1));
  if (key === 'k') return stay(moveLine(text, head, -1));
  if (key === 'w') return stay(moveW(text, head));
  if (key === 'b') return stay(moveB(text, head));
  if (key === '0') return stay(line.start);
  if (key === '$') return stay(line.end === line.start ? line.start : line.end - 1);
  if (key === 'x') {
    if (line.end === line.start || head >= line.end) return stay(head);
    pushUndo(memory, { text, head });
    const next = text.slice(0, head) + text.slice(head + 1);
    return stay(clampNormal(next, head), next);
  }
  if (key === 'dd') {
    pushUndo(memory, { text, head });
    const cut = deleteLine(text, head);
    memory.yank = cut.yanked;
    memory.linewise = true;
    return stay(clampNormal(cut.text, cut.head), cut.text);
  }
  if (key === 'yy') {
    memory.yank = text.slice(line.start, line.end);
    memory.linewise = true;
    return stay(head);
  }
  if (key === 'p') {
    pushUndo(memory, { text, head });
    const put = paste(text, head, memory.yank, memory.linewise);
    return stay(clampNormal(put.text, put.head), put.text);
  }
  if (key === 'u') {
    const prev = memory.undo.pop();
    if (!prev) return stay(head);
    return { text: prev.text, head: clampNormal(prev.text, prev.head), memory };
  }
  if (key === 'i') return beginInsert(box, head);
  if (key === 'a') return beginInsert(box, head < line.end ? head + 1 : line.end);
  if (key === 'A') return beginInsert(box, line.end);
  if (key === 'I') {
    let i = line.start;
    while (i < line.end && (text[i] === ' ' || text[i] === '\t')) i += 1;
    return beginInsert(box, i);
  }
  if (key === 'o') {
    pushUndo(memory, { text, head });
    const next = text.slice(0, line.end) + '\n' + text.slice(line.end);
    const at = line.end + 1;
    memory.mode = 'insert';
    memory.insertBase = { text: next, head: at };
    return { text: next, head: at, memory };
  }
  return null;
}

/** `handled` means the textarea must not apply the key itself. */
export function applyVimKey(box: VimBox, ev: VimKeyIn): { handled: boolean; box: VimBox } {
  if (ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return { handled: false, box };
  if (box.memory.mode === 'insert') {
    if (ev.key !== 'Escape') {
      if (box.memory.insertBase === null) {
        const memory = clone(box.memory);
        memory.insertBase = { text: box.text, head: box.head };
        return { handled: false, box: { ...box, memory } };
      }
      return { handled: false, box };
    }
    const memory = clone(box.memory);
    if (memory.insertBase && memory.insertBase.text !== box.text) pushUndo(memory, memory.insertBase);
    memory.insertBase = null;
    memory.mode = 'normal';
    memory.pending = '';
    const line = lineAt(box.text, box.head);
    const head = box.head > line.start ? box.head - 1 : line.start;
    return { handled: true, box: { text: box.text, head: clampNormal(box.text, head), memory } };
  }
  // Normal mode: plain character keys never insert and Enter never sends.
  const plain = ev.key.length === 1 || ev.key === 'Enter' || ev.key === 'Escape' || ev.key === 'Backspace' || ev.key === 'Delete';
  if (!plain) return { handled: false, box };
  if (ev.key === 'Enter' || ev.key === 'Escape' || ev.key === 'Backspace' || ev.key === 'Delete') {
    const memory = clone(box.memory);
    memory.pending = '';
    return { handled: true, box: { ...box, head: clampNormal(box.text, box.head), memory } };
  }
  const pending = box.memory.pending;
  if ((ev.key === 'd' || ev.key === 'y') && pending === '') {
    const memory = clone(box.memory);
    memory.pending = ev.key;
    return { handled: true, box: { ...box, memory } };
  }
  const name = pending === 'd' && ev.key === 'd' ? 'dd' : pending === 'y' && ev.key === 'y' ? 'yy' : ev.key;
  const next = command({ ...box, memory: { ...box.memory, pending: '' } }, name);
  if (next) return { handled: true, box: next };
  const memory = clone(box.memory);
  memory.pending = '';
  return { handled: true, box: { ...box, head: clampNormal(box.text, box.head), memory } };
}
