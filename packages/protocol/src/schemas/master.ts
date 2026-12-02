import { z } from 'zod';
import { ChatOptions, Id, PermissionMode, Session, SessionKind } from './entities.js';

/**
 * IDX-1587 slice 2: the project's master chat. `master.get` answers the chat or null (no chat until the first send); `master.ensure` is the
 * first send: it creates the chat (the same values the window's pickers chose) and links it to the project. One master per project.
 */
export const MasterGet = z.object({ sessionId: Id.nullable() }).strict();
export type MasterGet = z.infer<typeof MasterGet>;

export const masterMethods = {
  'master.get': { params: z.object({ projectId: Id }).strict(), result: MasterGet },
  'master.ensure': {
    params: z.object({
      projectId: Id,
      kind: SessionKind.optional(),
      profileId: Id.optional(),
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
      chatOptions: ChatOptions.optional(),
      meteredConsent: z.boolean().optional(),
      asPicked: z.boolean().optional(),
    }).strict(),
    result: z.object({ sessionId: Id, created: z.boolean(), session: Session }).strict(),
  },
  /** Every master chat (project id to chat id): the window marks them in its lists. */
  'master.list': { params: z.object({}).strict(), result: z.array(z.object({ projectId: Id, sessionId: Id }).strict()) },
} as const;
