import { z } from 'zod';
import { ChatOptions, Id, PermissionMode, Project, Session, SessionKind } from './entities.js';

/**
 * IDX-1587 slice 2: the project's master chat. `master.get` answers the chat or null (no chat until the first send); `master.ensure` is the
 * first send: it creates the chat (the same values the window's pickers chose) and links it to the project. One master per project.
 */
export const MasterGet = z.object({ sessionId: Id.nullable() }).strict();
export type MasterGet = z.infer<typeof MasterGet>;

export const masterMethods = {
  /** `projectId: null` = the app-level master (one, above every project; IDX-1587 slice 4). */
  'master.get': { params: z.object({ projectId: Id.nullable() }).strict(), result: MasterGet },
  'master.ensure': {
    params: z.object({
      projectId: Id.nullable(),
      kind: SessionKind.optional(),
      profileId: Id.optional(),
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
      chatOptions: ChatOptions.optional(),
      meteredConsent: z.boolean().optional(),
      asPicked: z.boolean().optional(),
    }).strict(),
    /** `project` is set for the app-level master: the throwaway folder it runs in (the window has not seen it yet). */
    result: z.object({ sessionId: Id, created: z.boolean(), session: Session, project: Project.optional() }).strict(),
  },
  /** IDX-1587 (rename): the person's own name for a coordinator chat (CEO or Team Lead); `null` = back to the default name. Answers the chat as renamed. */
  'master.rename': { params: z.object({ sessionId: Id, name: z.string().max(200).nullable() }).strict(), result: Session },
  /** Every master chat (project id to chat id; null = the app-level master): the window marks them in its lists. */
  'master.list': { params: z.object({}).strict(), result: z.array(z.object({ projectId: Id.nullable(), sessionId: Id }).strict()) },
} as const;
