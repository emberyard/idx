import { z } from 'zod';
import { Id, PanelLayout } from '@idx/protocol/schemas';
import { EDITOR_IDS } from '@idx/protocol/config';
import { IPC } from '../../shared/ipc';

const MAX_URL = 8_192;
const MAX_PATH = 4_096;

const ProjectId = Id.max(256);
const TabId = Id.max(256);
const Url = z.string().max(MAX_URL);
const AbsPath = z.string().min(2).max(MAX_PATH).startsWith('/').refine((p) => !p.includes('\0'), 'NUL in path');

export const WindowPatchSchema = z.strictObject({
  projectIds: z.array(ProjectId).max(500).optional(),
  activeProjectId: ProjectId.nullable().optional(),
  layout: PanelLayout.optional(),
});

/** Renderer panel rect in CSS px (fractional allowed); clampViewRect re-clips it. */
export const PanelRectSchema = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});

export const EditorSchema = z.enum([...EDITOR_IDS, 'default']);

/**
 * Argument tuple per renderer → main channel. Every renderer-supplied value is parsed here before use;
 * extra or malformed arguments are rejected.
 */
export const IPC_ARGS = {
  [IPC.bootstrap]: z.tuple([]),
  [IPC.windowGetState]: z.tuple([]),
  [IPC.windowUpdate]: z.tuple([WindowPatchSchema]),
  [IPC.windowMoveProject]: z.tuple([ProjectId, z.union([z.literal('new'), Id.max(256)])]),
  [IPC.windowOpenNew]: z.tuple([z.array(ProjectId).max(500).optional()]),
  [IPC.windowProjectMenu]: z.tuple([ProjectId]),
  [IPC.dragStart]: z.tuple([ProjectId]),
  [IPC.dragDrop]: z.tuple([z.number().int().nonnegative().max(10_000)]),
  [IPC.dragEnd]: z.tuple([]),
  [IPC.browserOpen]: z.tuple([ProjectId, Url.optional()]),
  [IPC.browserList]: z.tuple([ProjectId]),
  [IPC.browserSetPanel]: z.tuple([ProjectId, PanelRectSchema.nullable()]),
  [IPC.browserClose]: z.tuple([TabId]),
  [IPC.browserActivate]: z.tuple([TabId]),
  [IPC.browserNavigate]: z.tuple([TabId, Url]),
  [IPC.browserBack]: z.tuple([TabId]),
  [IPC.browserForward]: z.tuple([TabId]),
  [IPC.browserReload]: z.tuple([TabId]),
  [IPC.openExternal]: z.tuple([Url]),
  [IPC.pickFolder]: z.tuple([]),
  [IPC.pasteLastScreenshot]: z.tuple([]),
  [IPC.saveClipboardImage]: z.tuple([]),
  [IPC.revealInFinder]: z.tuple([AbsPath]),
  [IPC.openInEditor]: z.tuple([AbsPath, EditorSchema]),
  [IPC.listEditors]: z.tuple([]),
  [IPC.openRuntimeLicences]: z.tuple([]),
  [IPC.updateCheck]: z.tuple([]),
  [IPC.updateInstall]: z.tuple([]),
  [IPC.updateGetStatus]: z.tuple([]),
} as const;

export type IpcChannel = keyof typeof IPC_ARGS;
export type IpcArgs<C extends IpcChannel> = z.output<(typeof IPC_ARGS)[C]>;

/** Parse a channel's raw arguments or throw a short, non-echoing error. */
export function parseArgs<C extends IpcChannel>(channel: C, raw: readonly unknown[]): IpcArgs<C> {
  const r = IPC_ARGS[channel].safeParse(raw);
  if (!r.success) {
    const where = r.error.issues.map((i) => `${i.path.join('.') || '(args)'}: ${i.message}`).join('; ');
    throw new Error(`invalid arguments for ${channel}: ${where}`);
  }
  return r.data as IpcArgs<C>;
}
