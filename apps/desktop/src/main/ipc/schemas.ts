import { z } from 'zod';
import { Id, PanelLayout, ViewSpec } from '@idx/protocol/schemas';
import { ATTENTION, BROWSER, BROWSER_THROTTLE, CHAT_LINKS, COMPOSER, EDITOR_IDS, OBSERVABILITY, PERMISSIONS, TERMINAL_COPY, type BrowserThrottleId } from '@idx/protocol/config';
import { IPC_LIMITS, REMINDERS } from '@idx/protocol/config-desktop';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { IPC } from '../../shared/ipc';

const MAX_URL = IPC_LIMITS.urlChars;
const MAX_PATH = IPC_LIMITS.pathChars;

const ProjectId = Id.max(IPC_LIMITS.idChars);
const TabId = Id.max(IPC_LIMITS.idChars);
const Url = z.string().max(MAX_URL);
/** IDX-634: an absolute or `~/` path (main expands `~`). */
const isWinAbs = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p);
const LocalPath = z.string().min(1).max(MAX_PATH).refine((p) => p.startsWith('/') || p === '~' || p.startsWith('~/') || isWinAbs(p), 'not a local path').refine((p) => !p.includes('\0'), 'NUL in path');
const AbsPath = z.string().min(2).max(MAX_PATH).refine((p) => p.startsWith('/') || isWinAbs(p), 'not absolute').refine((p) => !p.includes('\0'), 'NUL in path');

export const WindowPatchSchema = z.strictObject({
  projectIds: z.array(ProjectId).max(IPC_LIMITS.projectsPerWindow).optional(),
  activeProjectId: ProjectId.nullable().optional(),
  layout: PanelLayout.optional(),
  // IDX-731: window-state sequence numbers (see WindowState / WindowPatch)
  rev: z.number().int().nonnegative().optional(),
  seenSeq: z.number().int().nonnegative().optional(),
});

/** Renderer panel rect in CSS px (fractional allowed); clampViewRect re-clips it. */
export const PanelRectSchema = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});

const Dim = z.number().int().min(BROWSER.deviceMin).max(BROWSER.deviceMax);
export const DeviceModeSchema = z.strictObject({
  id: z.string().min(1).max(BROWSER.deviceIdMaxChars), width: Dim, height: Dim, dpr: z.number().min(BROWSER.dprMin).max(BROWSER.dprMax),
  mobile: z.boolean(), touch: z.boolean(), rotated: z.boolean(),
});
const ThrottleSchema = z.enum(BROWSER_THROTTLE.map((t) => t.id) as [BrowserThrottleId, ...BrowserThrottleId[]]);
/** IDX-65 page-level browser actions. */
export const BrowserCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('zoom'), dir: z.enum(['in', 'out', 'reset']) }),
  z.strictObject({ type: z.literal('find'), text: z.string().max(BROWSER.findMaxChars), forward: z.boolean(), next: z.boolean() }),
  z.strictObject({ type: z.literal('stopFind') }),
  z.strictObject({ type: z.literal('hardReload') }),
  z.strictObject({ type: z.literal('devtools'), mode: z.enum(['bottom', 'detach']).nullable() }),
  z.strictObject({ type: z.literal('device'), device: DeviceModeSchema.nullable() }),
  z.strictObject({ type: z.literal('throttle'), id: ThrottleSchema }),
  z.strictObject({ type: z.literal('clearConsole') }),
  z.strictObject({ type: z.literal('openIn'), app: z.enum(['default', 'chrome']) }),
]);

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
  [IPC.windowMoveProject]: z.tuple([ProjectId, z.union([z.literal('new'), Id.max(IPC_LIMITS.idChars)]), z.object({ unlock: z.boolean().optional() }).optional()]),
  [IPC.windowMoveToDisplay]: z.tuple([ProjectId]),
  [IPC.windowReattach]: z.tuple([ProjectId]),
  [IPC.windowSetLocked]: z.tuple([z.boolean()]),
  [IPC.windowList]: z.tuple([]),
  [IPC.windowOpenNew]: z.tuple([z.array(ProjectId).max(IPC_LIMITS.projectsPerWindow).optional()]),
  [IPC.windowProjectMenu]: z.tuple([ProjectId]),
  [IPC.displaySetZoom]: z.tuple([z.number().finite()]),
  [IPC.displaySetTheme]: z.tuple([z.enum(['system', 'light', 'dark'])]),
  [IPC.displayCurrent]: z.tuple([]),
  [IPC.windowButtons]: z.tuple([]),
  [IPC.reminderSet]: z.tuple([z.strictObject({
    key: z.string().min(1).max(IPC_LIMITS.idChars), at: z.number().finite(),
    title: z.string().min(1).max(REMINDERS.titleChars), body: z.string().max(REMINDERS.bodyChars),
    projectId: ProjectId.optional(), sessionId: z.string().min(1).max(IPC_LIMITS.idChars).optional(),
  })]),
  [IPC.reminderCancel]: z.tuple([z.string().min(1).max(IPC_LIMITS.idChars)]),
  [IPC.attentionReport]: z.tuple([z.array(z.string().min(1).max(IPC_LIMITS.idChars)).max(ATTENTION.reportMax)]),
  [IPC.quickHide]: z.tuple([]),
  [IPC.quickOpen]: z.tuple([z.discriminatedUnion('to', [
    z.strictObject({ to: z.literal('chat'), projectId: ProjectId, sessionId: z.string().min(1).max(IPC_LIMITS.idChars) }),
    z.strictObject({ to: z.literal('settings') }),
  ])]),
  [IPC.quickPassClicks]: z.tuple([z.boolean()]),
  [IPC.quickNotStarted]: z.tuple([]),
  [IPC.quickSummon]: z.tuple([]),
  [IPC.quickKeyState]: z.tuple([]),
  [IPC.windowFocusProject]: z.tuple([ProjectId]),
  [IPC.windowOpenPlace]: z.tuple([ProjectId, z.object({ mode: z.enum(['default', 'newWindow', 'bringHere']).optional(), newWindow: z.boolean().optional(), sessionId: z.string().min(1).optional(), newChat: z.boolean().optional() })]),
  [IPC.windowReopenClosed]: z.tuple([]),
  [IPC.windowCloseSelf]: z.tuple([]),
  [IPC.dragStart]: z.tuple([ProjectId]),
  [IPC.dragDrop]: z.tuple([z.number().int().nonnegative().max(IPC_LIMITS.dropIndexMax)]),
  [IPC.dragEnd]: z.tuple([]),
  [IPC.browserOpen]: z.tuple([ProjectId, Url.optional()]),
  [IPC.browserOpenViewer]: z.tuple([ProjectId, Url]),
  [IPC.browserList]: z.tuple([ProjectId]),
  [IPC.browserSetPanel]: z.tuple([ProjectId, PanelRectSchema.nullable()]),
  [IPC.browserClose]: z.tuple([TabId]),
  [IPC.browserActivate]: z.tuple([TabId]),
  [IPC.browserMove]: z.tuple([TabId, z.union([z.object({ by: z.union([z.literal(-1), z.literal(1)]) }).strict(), z.object({ before: TabId }).strict(), z.object({ after: TabId }).strict()])]),
  [IPC.browserNavigate]: z.tuple([TabId, Url]),
  [IPC.browserSetPrefs]: z.tuple([z.string().max(MAX_URL).nullable(), z.string().max(MAX_URL).nullable()]),
  [IPC.browserBack]: z.tuple([TabId]),
  [IPC.browserForward]: z.tuple([TabId]),
  [IPC.browserReload]: z.tuple([TabId]),
  [IPC.browserCapture]: z.tuple([TabId]),
  [IPC.browserCaptureFull]: z.tuple([TabId]),
  [IPC.browserSnapshot]: z.tuple([TabId]),
  [IPC.browserConsole]: z.tuple([TabId]),
  [IPC.browserSelection]: z.tuple([TabId]),
  [IPC.browserAnnotate]: z.tuple([TabId, z.enum(['start', 'take', 'resume', 'stop'])]),
  [IPC.browserAnnotateShot]: z.tuple([TabId, z.object({ x: z.number().finite(), y: z.number().finite(), w: z.number().finite().positive(), h: z.number().finite().positive(), vw: z.number().finite().positive() }).strict()]),
  [IPC.browserSetTabPanel]: z.tuple([TabId, PanelRectSchema.nullable()]),
  [IPC.browserCommand]: z.tuple([TabId, BrowserCommandSchema]),
  [IPC.browserDevServers]: z.tuple([ProjectId]),
  [IPC.browserStopDevServer]: z.tuple([ProjectId, z.number().int().positive()]),
  [IPC.browserClearRecent]: z.tuple([ProjectId]),
  [IPC.browserReports]: z.tuple([ProjectId]),
  [IPC.browserRemoveReport]: z.tuple([ProjectId, z.string().min(1).max(IPC_LIMITS.pathChars)]),
  [IPC.openExternal]: z.tuple([Url]),
  // IDX-108: `purpose: 'keep'` starts in ~/code (else ~); title and button are the dialog's own words.
  [IPC.saveTextFile]: z.tuple([z.strictObject({ suggestedName: z.string().min(1).max(IPC_LIMITS.pathChars), text: z.string().max(TERMINAL_COPY.save.maxChars) })]),
  [IPC.pickFolder]: z.tuple([z.strictObject({ purpose: z.enum(['add', 'keep']).optional(), title: z.string().max(IPC_LIMITS.dialogTitleChars).optional(), buttonLabel: z.string().max(IPC_LIMITS.dialogButtonChars).optional() }).optional()]),
  [IPC.pasteLastScreenshot]: z.tuple([]),
  [IPC.saveClipboardImage]: z.tuple([]),
  [IPC.prepareAttachments]: z.tuple([z.array(AbsPath).min(1).max(COMPOSER.maxAttachments)]),
  [IPC.revealInFinder]: z.tuple([AbsPath]),
  [IPC.copyFileToClipboard]: z.tuple([AbsPath, z.enum(['image', 'file'])]),
  [IPC.openInEditor]: z.tuple([AbsPath, EditorSchema]),
  [IPC.readMarkdown]: z.tuple([AbsPath]),
  [IPC.viewFile]: z.tuple([AbsPath]),
  [IPC.fileThumbnail]: z.tuple([AbsPath]),
  [IPC.pathInfo]: z.tuple([z.array(LocalPath).min(1).max(CHAT_LINKS.statBatch)]),
  [IPC.listEditors]: z.tuple([]),
  [IPC.openRuntimeLicences]: z.tuple([]),
  [IPC.secretsReset]: z.tuple([]),
  [IPC.hostRestartSilent]: z.tuple([]),
  [IPC.permList]: z.tuple([]),
  [IPC.permGrant]: z.tuple([z.string().min(1).max(PERMISSIONS.idMax)]),
  [IPC.permOpenPane]: z.tuple([z.string().min(1).max(PERMISSIONS.idMax)]),
  [IPC.dataPlan]: z.tuple([]),
  [IPC.dataRemoveAll]: z.tuple([]),
  [IPC.recoveryRun]: z.tuple([z.enum(['restoreLatest', 'restoreBackup', 'startFresh', 'openAnyway', 'retry', 'openFolder', 'quit']), z.string().min(1).max(DB_SAFETY.nameMax).optional()]),
  [IPC.dbRestore]: z.tuple([z.string().min(1).max(DB_SAFETY.nameMax)]),
  [IPC.updateCheck]: z.tuple([]),
  [IPC.updateInstall]: z.tuple([]).rest(z.object({ confirmed: z.literal(true) }).strict()),
  [IPC.updateArm]: z.tuple([z.boolean()]),
  [IPC.updateSkip]: z.tuple([]),
  [IPC.updateGetStatus]: z.tuple([]),
  [IPC.nightlyInfo]: z.tuple([]),
  [IPC.nightlyRun]: z.tuple([z.enum(['update', 'apply', 'rollback', 'reseed'])]),
  [IPC.rollbackInfo]: z.tuple([]),
  [IPC.rollbackInstall]: z.tuple([z.string().regex(/^\d+\.\d+\.\d+$/)]),
  [IPC.rollbackOpenDmg]: z.tuple([z.string().regex(/^\d+\.\d+\.\d+$/)]),
  [IPC.rollbackRestoreAndQuit]: z.tuple([z.string().regex(/^\d+\.\d+\.\d+$/)]),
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
  [IPC.obsReadLog]: z.tuple([z.string().min(1).max(100)]),
  [IPC.obsReport]: z.tuple([ObsReportSchema]),
  [IPC.hostsList]: z.tuple([]),
  [IPC.hostsCurrent]: z.tuple([]),
  [IPC.hostsAddAddress]: z.tuple([z.strictObject({
    name: z.string().min(1).max(80),
    address: z.string().min(1).max(200),
    port: z.number().int().min(1).max(65535),
    token: z.string().min(16).max(128),
  })]),
  [IPC.hostsAddSsh]: z.tuple([z.strictObject({
    name: z.string().min(1).max(80),
    target: z.string().min(1).max(200),
    sshPort: z.number().int().min(1).max(65535).optional(),
    identity: z.string().min(1).max(500).optional(),
    dataDir: z.string().min(1).max(500),
    remotePort: z.number().int().min(1).max(65535),
  })]),
  [IPC.hostsRemove]: z.tuple([z.string().min(1).max(80)]),
  [IPC.hostsUse]: z.tuple([z.string().min(1).max(80).nullable()]),
  [IPC.hostsPreview]: z.tuple([z.number().int().min(1).max(65535)]),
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
