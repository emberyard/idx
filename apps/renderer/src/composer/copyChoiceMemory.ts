/** The new-chat choice, kept off the draft so a saved draft stays the chips it already was. */
const pending = new Map<string, 'copy' | 'folder'>();

export function setPendingCopyChoice(projectId: string, mode: 'copy' | 'folder'): void {
  pending.set(projectId, mode);
}

export function pendingCopyChoice(projectId: string): 'copy' | 'folder' | undefined {
  return pending.get(projectId);
}
