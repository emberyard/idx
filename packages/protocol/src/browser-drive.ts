import { z } from 'zod';
import { PANES_DRIVE, type BrowserDriveOp } from './config-panes.js';
import { ProjectId } from './schemas/entities.js';

const op = z.enum(PANES_DRIVE.ops);

/** What the host asks the app to do in the project's browser. */
export const BrowserDriveEvent = z.object({
  id: z.string().min(1).max(PANES_DRIVE.idMax),
  projectId: ProjectId,
  op,
  url: z.string().max(PANES_DRIVE.urlMax).optional(),
  tabId: z.string().max(PANES_DRIVE.tabMax).optional(),
  selector: z.string().max(PANES_DRIVE.selectorMax).optional(),
  text: z.string().max(PANES_DRIVE.textMax).optional(),
}).strict();
export type BrowserDriveEvent = z.infer<typeof BrowserDriveEvent>;

/** What the app reports back. `ok: false` carries a sentence the person can read. */
export const BrowserDriveResultParams = z.object({
  id: z.string().min(1).max(PANES_DRIVE.idMax),
  ok: z.boolean(),
  tabId: z.string().max(PANES_DRIVE.tabMax).optional(),
  url: z.string().max(PANES_DRIVE.urlMax).optional(),
  title: z.string().max(PANES_DRIVE.titleMax).optional(),
  text: z.string().max(PANES_DRIVE.textMax).optional(),
  error: z.string().max(PANES_DRIVE.errorMax).optional(),
}).strict();
export type BrowserDriveResult = z.infer<typeof BrowserDriveResultParams>;

export type BrowserDriveAsk = Omit<BrowserDriveEvent, 'id'>;

/** One catalogue row. Spread into the shared tool list; the words live in config-panes. */
export const browserDriveTool = {
  name: PANES_DRIVE.tool,
  group: 'chats' as const,
  effect: 'change' as const,
  idempotent: false,
  title: PANES_DRIVE.title,
  help: PANES_DRIVE.help,
  input: z.object({
    op: op.describe('open, back, forward, reload, read, click or type.'),
    url: z.string().min(1).max(PANES_DRIVE.urlMax).optional().describe('Address to open. http is added when it is missing.'),
    projectId: ProjectId.optional().describe("A project id. Empty means this chat's project."),
    tabId: z.string().min(1).max(PANES_DRIVE.tabMax).optional().describe('A tab from an earlier answer. Empty means the page you opened last; the tab in front only if you opened none.'),
    selector: z.string().min(1).max(PANES_DRIVE.selectorMax).optional().describe('CSS selector for click or type.'),
    text: z.string().max(PANES_DRIVE.textMax).optional().describe('Text to put in the field. Replaces what is there.'),
  }).strict(),
};

export type { BrowserDriveOp };
