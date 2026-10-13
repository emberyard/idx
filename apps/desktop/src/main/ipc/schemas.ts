import { z } from 'zod';
import { Id, PanelLayout, ViewSpec } from '@idx/protocol/schemas';
import { COMPOSER, EDITOR_IDS, OBSERVABILITY } from '@idx/protocol/config';
import { IPC_LIMITS } from '@idx/protocol/config-desktop';
import { IPC } from '../../shared/ipc';

const MAX_URL = IPC_LIMITS.urlChars;
const MAX_PATH = IPC_LIMITS.pathChars;

const ProjectId = Id.max(IPC_LIMITS.idChars);
const TabId = Id.max(IPC_LIMITS.idChars);
const Url = z.string().max(MAX_URL);
const AbsPath = z.string().min(2).max(MAX_PATH).startsWith('/').refine((p) => !p.includes('\0'), 'NUL in path');

export const WindowPatchSchema = z.strictObject({
  projectIds: z.array(ProjectId).max(IPC_LIMITS.projectsPerWindow).optional(),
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

/** IDX-67: a renderer error report. Lengths are capped here; main redacts before anything is written. */
export const ObsReportSchema = z.strictObject({
  component: z.string().min(1).max(OBSERVABILITY.errors.componentMaxChars),
  kind: z.enum(['boundary', 'onerror', 'unhandledRejection']),
  message: z.string().max(OBSERVABILITY.errors.messageMaxChars * 4),
  stack: z.string().max(OBSERVABILITY.errors.stackMaxChars * 2).optional(),
});
const BundleNote = z.string().max(OBSERVABILITY.bundle.noteMaxChars);

/**
 * Argument tuple per renderer → main channel. Every renderer-supplied value is parsed here before use;
 * extra or malformed arguments are rejected.
 */
export const IPC_ARGS = {
  [IPC.bootstrap]: z.tuple([]),
  [IPC.windowGetState]: z.tuple([]),
  [IPC.windowUpdate]: z.tuple([WindowPatchSchema]),
  [IPC.windowMoveProject]: z.tuple([ProjectId, z.union([z.literal('new'), Id.max(IPC_LIMITS.idChars)])]),
  [IPC.windowOpenNew]: z.tuple([z.array(ProjectId).max(IPC_LIMITS.projectsPerWindow).optional()]),
  [IPC.windowProjectMenu]: z.tuple([ProjectId]),
  [IPC.windowFocusProject]: z.tuple([ProjectId]),
  [IPC.windowReopenClosed]: z.tuple([]),
  [IPC.dragStart]: z.tuple([ProjectId]),
  [IPC.dragDrop]: z.tuple([z.number().int().nonnegative().max(IPC_LIMITS.dropIndexMax)]),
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
  [IPC.browserCapture]: z.tuple([TabId]),
  [IPC.openExternal]: z.tuple([Url]),
  [IPC.pickFolder]: z.tuple([]),
  [IPC.pasteLastScreenshot]: z.tuple([]),
  [IPC.saveClipboardImage]: z.tuple([]),
  [IPC.prepareAttachments]: z.tuple([z.array(AbsPath).min(1).max(COMPOSER.maxAttachments)]),
  [IPC.revealInFinder]: z.tuple([AbsPath]),
  [IPC.openInEditor]: z.tuple([AbsPath, EditorSchema]),
  [IPC.listEditors]: z.tuple([]),
  [IPC.openRuntimeLicences]: z.tuple([]),
  [IPC.secretsReset]: z.tuple([]),
  [IPC.dataPlan]: z.tuple([]),
  [IPC.dataRemoveAll]: z.tuple([]),
  [IPC.updateCheck]: z.tuple([]),
  [IPC.updateInstall]: z.tuple([]),
  [IPC.updateGetStatus]: z.tuple([]),
  [IPC.viewPopOut]: z.tuple([ViewSpec]),
  [IPC.viewDock]: z.tuple([Id.max(IPC_LIMITS.idChars)]),
  [IPC.viewDockWindow]: z.tuple([]),
  [IPC.viewFocus]: z.tuple([Id.max(IPC_LIMITS.idChars)]),
  [IPC.obsDiagnostics]: z.tuple([]),
  [IPC.obsClearErrors]: z.tuple([]),
  [IPC.obsStartup]: z.tuple([]),
  [IPC.obsBundlePreview]: z.tuple([BundleNote]),
  [IPC.obsBundleSave]: z.tuple([BundleNote]),
  [IPC.obsRevealLogs]: z.tuple([]),
  [IPC.obsReport]: z.tuple([ObsReportSchema]),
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
