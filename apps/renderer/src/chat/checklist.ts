/*
 * ticket 243: the agent's own checklist. The pure reader moved to `@idx/protocol/checklist` (ticket 460) so the host's memory record
 * reads open items with the same rules as the chat's checklist; this file keeps the renderer's import path.
 */
export { chatChecklist, type Checklist, type ChecklistItem, type ItemStatus } from '@idx/protocol/checklist';
