/**
 * ticket 1563: the key that jumps focus between the two sections of the sidebar column (Chats, Projects). From a row or header inside one section it lands on the header of
 * the next shown section (wrapping); from anywhere else it lands on the first shown section's header. A folded section is landed on too: its header opens it.
 */
export function jumpSidebarSection(root: ParentNode = document): boolean {
  const heads = [...root.querySelectorAll<HTMLElement>('[data-section-toggle]')].filter((el) => !el.closest('[hidden], [inert], [aria-hidden="true"]'));
  if (heads.length === 0) return false;
  const here = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-section-id]')?.getAttribute('data-section-id') ?? null : null;
  const at = here === null ? -1 : heads.findIndex((h) => h.closest('[data-section-id]')?.getAttribute('data-section-id') === here);
  const next = heads[(at + 1) % heads.length]!;
  next.focus();
  return true;
}
