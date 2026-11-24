import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The slice of fs a crash-safe replace needs. Tests inject one that tears a direct write. */
export interface AtomicIo {
  mkdirSync(path: string, opts: { recursive: boolean }): void;
  writeFileSync(path: string, data: string): void;
  renameSync(from: string, to: string): void;
}

export const nodeAtomicIo: AtomicIo = { mkdirSync, writeFileSync, renameSync };

/**
 * Replace `file` by writing a sibling temp and renaming it over the target.
 * A crash mid-write leaves the previous file intact (`writeFileSync` truncates in place).
 */
export function writeAtomic(file: string, data: string, io: AtomicIo = nodeAtomicIo): void {
  io.mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  io.writeFileSync(tmp, data);
  io.renameSync(tmp, file);
}
