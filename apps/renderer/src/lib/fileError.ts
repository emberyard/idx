import { FILE_ERROR_KINDS, type FileErrorKind } from '#config';

/** Ticket 1780: the reason the host gave for a failed read (`data.fileError` on its error), or null when it gave none. */
export function fileErrorKindOf(e: unknown): FileErrorKind | null {
  const k = (e as { data?: { fileError?: unknown } } | null)?.data?.fileError;
  return typeof k === 'string' && (FILE_ERROR_KINDS as readonly string[]).includes(k) ? (k as FileErrorKind) : null;
}
