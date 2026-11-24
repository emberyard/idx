import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { nodeAtomicIo, writeAtomic, type AtomicIo } from '../atomic-write';
import type { WindowHint } from './window-manager';

const Hint = z.object({
  id: z.string().min(1),
  bounds: z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }),
});

/** Validated hint with integer bounds; anything else is "no hint" (the early window then opens fresh). */
export function parseWindowHint(raw: unknown): WindowHint | null {
  const r = Hint.safeParse(raw);
  if (!r.success) return null;
  const b = r.data.bounds;
  const bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
  return bounds.width > 0 && bounds.height > 0 ? { id: r.data.id, bounds } : null;
}

export function readWindowHint(file: string): WindowHint | null {
  try {
    return parseWindowHint(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

export function writeWindowHint(file: string, hint: WindowHint, io: AtomicIo = nodeAtomicIo): void {
  try {
    writeAtomic(file, JSON.stringify(hint), io);
  } catch {
    // Best effort: without a hint the next launch opens a fresh early window and restore moves it into place.
  }
}
